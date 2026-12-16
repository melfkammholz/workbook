-- | The theory file of an exercise: data types, signatures, definitions, laws
--   that may be used, and the laws to prove. See README.md for the format.
module EqCheck.Theory
  ( Theory(..), Rule(..), Goal(..), Source(..), parseTheory, theoryCtx ) where

import Control.Monad
import Control.Monad.State.Strict
import Data.Char (isDigit, isSpace)
import Data.List (nub, (\\))
import qualified Data.Map.Strict as M

import EqCheck.Infer
import EqCheck.Syntax

data Source = Definition String | Law String deriving (Eq, Ord, Show)

-- | Its type unknowns are negative, so they never clash with those of a proof.
data Rule = Rule
  { rSource  :: Source
  , rLeft    :: Term Type
  , rRight   :: Term Type
  , rEarlier :: [Term Type]   -- ^ left sides of the equations above it (definitions): they take precedence
  } deriving Show

data Goal = Goal
  { gName  :: String
  , gLeft  :: Term Type
  , gRight :: Term Type
  , gArity :: Int             -- ^ how many arguments the two sides still take
  } deriving Show

data Theory = Theory
  { tSigs  :: Sigs                       -- ^ functions and constructors
  , tFix   :: M.Map String Fixity
  , tCons  :: M.Map String [(String, Int)]  -- ^ for a constructor, all constructors of its type with their arities
  , tRules :: [Rule]
  , tGoals :: [Goal]
  } deriving Show

theoryCtx :: Theory -> Ctx
theoryCtx t = Ctx (`knownIn` tSigs t) (tFix t)

knownIn :: String -> Sigs -> Bool
knownIn s sigs = s == ":" || s `M.member` sigs

data Block = Define | LawB String | ProveB String
type Err = (Int, Problem)

parseTheory :: String -> Either Err Theory
parseTheory src = do
  toks <- forM (zip [1 ..] (lines src)) $ \(n, l) ->
    (,,) n (all isSpace (take 1 l)) . fst <$> at n (tokenize l)
  let ls = [x | x@(_, _, ts) <- toks, map tTok ts /= [TEnd]]
  (th, eqs) <- foldM declare (base, []) (blocks ls)
  foldM equation th (reverse eqs) >>= finish
  where
    base = Theory M.empty standardFixities
             (M.fromList [("[]", list), (":", list), ("()", [("()", 0)])]) [] []
    list = [("[]", 0), (":", 2)]
    finish t | null (tGoals t) = Left (1, Problem 1 "the theory has no `prove` block")
             | otherwise = Right t { tRules = reverse (tRules t), tGoals = reverse (tGoals t) }

at :: Int -> Either Problem a -> Either Err a
at n = either (Left . (,) n) Right

-- | A line that starts in column 1, with the indented lines below it.
blocks :: [(Int, Bool, [Tok])] -> [((Int, [Tok]), [(Int, [Tok])])]
blocks [] = []
blocks ((n, _, ts) : rest) = ((n, ts), [(m, us) | (m, _, us) <- inside]) : blocks others
  where (inside, others) = span (\(_, i, _) -> i) rest

type Pending = [(Block, Int, [Tok])]

declare :: (Theory, Pending) -> ((Int, [Tok]), [(Int, [Tok])]) -> Either Err (Theory, Pending)
declare (th, eqs) ((n, ts), body) = case map tTok ts of
  TName "define" : _ -> block Define (drop 1 ts)
  TName "law" : TLit s : _ -> block (LawB (unquote s)) (drop 2 ts)
  TName "prove" : TLit s : _ -> block (ProveB (unquote s)) (drop 2 ts)
  TName k : _ | k `elem` ["law", "prove"] -> bad ("write `" ++ k ++ " \"Name\"`")
  TName k : _ | k `elem` ["data", "newtype"] -> flat $ do
    (ty, cons) <- at n (runP dataP (joined (drop 1 ts)))
    let sigs = [(c, foldr fn ty as) | (c, as) <- cons]
        arities = [(c, length as) | (c, as) <- cons]
    forM_ sigs (fresh . fst)
    pure (th { tSigs = M.union (M.fromList sigs) (tSigs th)
             , tCons = M.union (M.fromList [(c, arities) | (c, _) <- cons]) (tCons th) }, eqs)
  TName k : TLit p : ops | Just a <- lookup k [("infixl", L), ("infixr", R), ("infix", N)], all isDigit p -> flat $
    pure (th { tFix = foldr (\o -> M.insert o (Fixity a (read p))) (tFix th) (concatMap opName ops) }, eqs)
  _ -> flat $ do
    (names, ty) <- at n (runP sigP (joined ts))
    forM_ names fresh
    pure (th { tSigs = foldr (`M.insert` ty) (tSigs th) names }, eqs)
  where
    bad m = Left (n, Problem 1 m)
    fresh c = when (c `M.member` tSigs th) (bad ("`" ++ c ++ "` is declared twice"))
    flat r = r
    joined us = filter ((/= TEnd) . tTok) (us ++ concatMap snd body) ++ [Tok (maximum (map tCol us)) TEnd]
    block b first =
      let ls = [(n, first) | map tTok first /= [TEnd]] ++ body
      in if null ls then bad "this block has no equation"
         else pure (th, reverse [(b, m, us) | (m, us) <- ls] ++ eqs)
    unquote = init . drop 1
    opName t = case t of { TOp o -> [o]; TName o -> [o]; _ -> [] }

dataP :: P (Type, [(String, [Type])])
dataP = do
  ty <- typeP
  expect (TRes "=")
  let con = do
        t <- typeP                       -- a constructor with its fields reads like a type
        case tySpine t [] of
          (TCon c, as) -> pure (c, as)
          _ -> failHere "expected a constructor"
      more = do
        t <- peek
        if t == TRes "|" then next >> ((:) <$> con <*> more) else pure []
  cons <- (:) <$> con <*> more
  pure (ty, cons)
  where tySpine t as = case t of { TApp f a -> tySpine f (a : as); _ -> (t, as) }

sigP :: P ([String], Type)
sigP = do
  ns <- names
  expect (TRes "::")
  (,) ns <$> typeP
  where
    names = do
      n <- name
      t <- peek
      if t == TPunct ',' then next >> (n :) <$> names else pure [n]
    name = do
      t <- peek
      case t of
        TName s -> s <$ next
        TPunct '(' -> do
          _ <- next
          o <- next
          expect (TPunct ')')
          case o of { TOp s -> pure s; _ -> failHere "expected an operator" }
        _ -> failHere "expected a declaration: `data`, `infixl`, a type signature, `define`, `law` or `prove`"

equation :: Theory -> (Block, Int, [Tok]) -> Either Err Theory
equation th (b, n, ts) = do
  (l0, r0, ann) <- at n (runP eqP ts)
  let l1 = wildcards l0
  (l, r, ty) <- either (Left . (,) n . Problem 1) Right (typed l1 r0 ann)
  let generic k = mapTypes k
      neg = renameMetas (\m -> TMeta (negate m - 1))
      rigid = renameMetas (\m -> TVar ("t" ++ show m))
      rule s earlier = th { tRules = Rule s (normalize (generic neg l)) (normalize (generic neg r)) earlier : tRules th }
  case b of
    LawB name -> pure (rule (Law name) [])
    ProveB name -> do
      when (any ((== name) . gName) (tGoals th)) (bad ("there are two laws to prove named \"" ++ name ++ "\""))
      pure th { tGoals = Goal name (normalize (generic rigid l)) (normalize (generic rigid r)) (arity ty) : tGoals th }
    Define -> case spine l of
      (Const f _, args) | not (isConName f) -> do
        let vs = concatMap vars args
        when (nub vs /= vs) (bad "a variable occurs twice on the left")
        case nub (vars r) \\ vs of
          v : _ -> bad ("`" ++ v ++ "` is not bound on the left (does it lack a type signature?)")
          []    -> pure ()
        pure (rule (Definition f) [rLeft q | q <- tRules th, rSource q == Definition f])
      _ -> bad "the left side must be a function with a type signature, applied to patterns"
  where
    ctx = theoryCtx th
    bad m = Left (n, Problem 1 m)
    eqP = do
      l <- exprP ctx
      expect (TRes "=")
      r <- exprP ctx
      t <- peek
      ann <- if t == TRes "::" then next >> Just <$> typeP else pure Nothing
      pure (l, r, ann)
    typed l r ann = flip evalStateT emptyInfers $ do
      (l', tl) <- infer (tFix th) (tSigs th) l
      (r', tr) <- infer (tFix th) (tSigs th) r
      let msg x y = "the two sides have the types `" ++ showType x ++ "` and `" ++ showType y ++ "`"
      unifyM msg tl tr
      forM_ ann $ \a -> do
        -- in a law to prove, the type variables stay fixed; elsewhere they stand for any type
        a' <- case b of { ProveB _ -> pure a; _ -> instantiate a }
        unifyM (\x y -> "the sides have the type `" ++ showType x ++ "`, not `" ++ showType y ++ "`") tl a'
      s <- gets iSubst
      pure (zonkTerm s l', zonkTerm s r', zonk s tl)
    arity t = case t of { TApp (TApp (TCon "->") _) r -> 1 + arity r; _ -> 0 :: Int }

renameMetas :: (Int -> Type) -> Type -> Type
renameMetas f t = case t of
  TMeta m  -> f m
  TApp a b -> TApp (renameMetas f a) (renameMetas f b)
  _        -> t

-- | Every @_@ becomes a variable of its own.
wildcards :: Term () -> Term ()
wildcards t = evalState (go t) (1 :: Int)
  where
    go x = case x of
      Var "_"  -> state (\i -> (Var ("_" ++ show i), i + 1))
      App f a  -> App <$> go f <*> go a
      RSec o e -> RSec <$> go o <*> go e
      _        -> pure x
