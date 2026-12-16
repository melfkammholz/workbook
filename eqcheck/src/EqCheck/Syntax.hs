-- | Terms and types, and reading and printing them. The syntax is a small part
--   of Haskell: application, operators, sections, lists, tuples and literals.
module EqCheck.Syntax
  ( Term(..), Type(..), fn, listOf, tupleCon
  , Problem(..), Ctx(..), Fixity(..), Assoc(..), standardFixities
  , Tok(..), T(..), tokenize, P, runP, peek, next, expect, failHere, exprP, typeP
  , mkApp, spine, normalize, isConName, isOpName, vars, showTerm, showType, showName
  ) where

import Control.Monad
import Control.Monad.State.Strict
import Data.Char
import Data.List (intercalate)
import qualified Data.Map.Strict as M

-- | The annotation @t@ is @()@ after parsing and the type of the constant after inference.
data Term t
  = Var String
  | Const String t             -- ^ a known function, constructor or literal
  | App (Term t) (Term t)
  | RSec (Term t) (Term t)     -- ^ @(op e)@; a left section is a plain application
  deriving (Eq, Show)

data Type = TVar String | TMeta Int | TCon String | TApp Type Type
  deriving (Eq, Show)

infixr 5 `fn`
fn :: Type -> Type -> Type
fn a = TApp (TApp (TCon "->") a)

listOf :: Type -> Type
listOf = TApp (TCon "[]")

tupleCon :: Int -> String
tupleCon n = "(" ++ replicate (n - 1) ',' ++ ")"

mkApp :: Term t -> [Term t] -> Term t
mkApp = foldl App

spine :: Term t -> (Term t, [Term t])
spine = go []
  where go as (App f x) = go (x : as) f
        go as t         = (t, as)

-- | @(op e) x@ and @x op e@ are the same term.
normalize :: Term t -> Term t
normalize t = case t of
  App f x -> case normalize f of
    RSec op e -> App (App op (normalize x)) e
    f'        -> App f' (normalize x)
  RSec op e -> RSec (normalize op) (normalize e)
  _         -> t

vars :: Term t -> [String]
vars t = case t of
  Var x    -> [x]
  Const {} -> []
  App f x  -> vars f ++ vars x
  RSec o e -> vars o ++ vars e

-- | Constructors and literals: different ones are never equal.
isConName :: String -> Bool
isConName []        = False
isConName s@(c : _) = isUpper c || isDigit c || c `elem` ":\"'[(" || (c == '-' && any isDigit s)

isOpName :: String -> Bool
isOpName s = not (null s) && all isSym s

isSym :: Char -> Bool
isSym c = c `elem` "!#$%&*+./<=>?@\\^|-~:" || (not (isAscii c) && (isSymbol c || isPunctuation c))

--------------------------------------------------------------------------------
-- Tokens

-- | A column (from 1) and a message.
data Problem = Problem { pCol :: Int, pMsg :: String } deriving (Eq, Show)

data T = TName String | TUpper String | TOp String | TRes String | TLit String | TPunct Char | TEnd
  deriving (Eq, Show)

data Tok = Tok { tCol :: Int, tTok :: T } deriving (Eq, Show)

-- | The tokens of a line and its comment.
tokenize :: String -> Either Problem ([Tok], Maybe String)
tokenize = go 1
  where
    go n s = case s of
      [] -> Right ([Tok n TEnd], Nothing)
      c : cs
        | isSpace c -> go (n + 1) cs
        | (ds, rest) <- span (== '-') s, length ds >= 2, not (any isSym (take 1 rest)) ->
            Right ([Tok n TEnd], Just (trim rest))
        | isAlpha c || c == '_' -> let (w, r) = span (\x -> isAlphaNum x || x `elem` "_'") s
                                   in emit (if isUpper c then TUpper w else TName w) w r
        | isDigit c -> let (w, r) = span isDigit s in emit (TLit w) w r
        | c == '"' -> quoted '"' s
        | c == '\'' -> quoted '\'' s
        | c `elem` "()[],`" -> emit (TPunct c) [c] cs
        | isSym c -> let (w, r) = span isSym s
                     in emit (if w `elem` ["=", "::", "->", "=>", "\\", "|", "@", "<-", ".."] then TRes w else TOp w) w r
        | otherwise -> Left (Problem n ("unexpected character " ++ show c))
      where
        emit t w r = do (ts, k) <- go (n + length w) r
                        Right (Tok n t : ts, k)
        quoted q str = case lit q (drop 1 str) of
          Just (w, r) -> emit (TLit (q : w)) (q : w) r
          Nothing     -> Left (Problem n "this literal is not closed")
    lit q str = case str of
      '\\' : x : r     -> (\(w, r') -> ('\\' : x : w, r')) <$> lit q r
      x : r | x == q   -> Just ([q], r)
            | otherwise -> (\(w, r') -> (x : w, r')) <$> lit q r
      []               -> Nothing
    trim = f . f where f = reverse . dropWhile isSpace

--------------------------------------------------------------------------------
-- Parser

data Assoc = L | R | N deriving (Eq, Show)
data Fixity = Fixity Assoc Int deriving (Eq, Show)

-- | What the parser must know: the functions and constructors, and fixities.
data Ctx = Ctx { ctxKnown :: String -> Bool, ctxFix :: M.Map String Fixity }

standardFixities :: M.Map String Fixity
standardFixities = M.fromList
  [ (o, Fixity a p)
  | (a, p, os) <- [ (R, 9, "."), (L, 9, "!!"), (R, 8, "^"), (L, 7, "* / `div` `mod`"), (L, 6, "+ -"), (R, 6, "<>")
                  , (R, 5, ": ++"), (N, 4, "== /= < <= > >= `elem`"), (L, 4, "<$> <$ $> <*> *> <*")
                  , (R, 3, "&&"), (R, 2, "||"), (L, 1, ">> >>= &"), (R, 1, "=<< >=> <=<"), (R, 0, "$ $!") ]
  , o <- map (filter (/= '`')) (words os) ]

fixityOf :: Ctx -> String -> Fixity
fixityOf c o = M.findWithDefault (Fixity L 9) o (ctxFix c)

type P = StateT [Tok] (Either Problem)

runP :: P a -> [Tok] -> Either Problem a
runP p = evalStateT (p <* end)
  where end = do t <- peek
                 unless (t == TEnd) (failHere ("unexpected " ++ showTok t))

peek :: P T
peek = gets (maybe TEnd tTok . firstOf)
  where firstOf ts = case ts of { t : _ -> Just t; [] -> Nothing }

next :: P T
next = do t <- peek
          modify (\ts -> case ts of { _ : r@(_ : _) -> r; _ -> ts })
          pure t

failHere :: String -> P a
failHere m = do
  ts <- get
  lift (Left (Problem (case ts of { t : _ -> tCol t; [] -> 1 }) m))

expect :: T -> P ()
expect t = do
  t' <- peek
  if t == t' then void next else failHere ("expected " ++ showTok t ++ " but found " ++ showTok t')

showTok :: T -> String
showTok t = case t of
  TName s -> q s; TUpper s -> q s; TOp s -> q s; TRes s -> q s; TLit s -> q s
  TPunct c -> q [c]; TEnd -> "the end of the line"
  where q s = "`" ++ s ++ "`"

exprP :: Ctx -> P (Term ())
exprP ctx = do
  (xs, trailing) <- items ctx
  case trailing of
    Just _  -> failHere "an operand is missing after the operator"
    Nothing -> resolve ctx xs

-- | Operands and operators in turn, and the operator at the end, if any (a left section).
items :: Ctx -> P ((Term (), [(String, Term ())]), Maybe String)
items ctx = do
  x <- operand ctx
  let go acc = do
        o <- operator ctx
        case o of
          Nothing -> pure ((x, reverse acc), Nothing)
          Just op -> do
            t <- peek
            if t == TPunct ')' then pure ((x, reverse acc), Just op) else do
              y <- operand ctx
              go ((op, y) : acc)
  go []

operator :: Ctx -> P (Maybe String)
operator ctx = do
  t <- peek
  case t of
    TOp o -> do
      unless (ctxKnown ctx o) (failHere ("the operator `" ++ o ++ "` is not known here"))
      Just o <$ next
    TPunct '`' -> do
      _ <- next
      n <- peek
      case n of
        TName s  | ctxKnown ctx s -> next >> expect (TPunct '`') >> pure (Just s)
        TUpper s | ctxKnown ctx s -> next >> expect (TPunct '`') >> pure (Just s)
        _ -> failHere (showTok n ++ " is not a function known here")
    _ -> pure Nothing

resolve :: Ctx -> (Term (), [(String, Term ())]) -> P (Term ())
resolve ctx (x0, rest0) = fst <$> climb 0 x0 rest0
  where
    climb p l ((o, r) : more)
      | Fixity a q <- fixityOf ctx o, q >= p = do
          (r', more') <- inner a q r more
          let l' = App (App (Const o ()) l) r'
          case more' of
            (o2, _) : _ | Fixity a2 q2 <- fixityOf ctx o2, q2 == q, a == N || a2 /= a ->
              failHere ("`" ++ o ++ "` and `" ++ o2 ++ "` need parentheses here")
            _ -> climb p l' more'
    climb _ l more = pure (l, more)
    inner a q r more = climb (if a == R then q else q + 1) r more

operand :: Ctx -> P (Term ())
operand ctx = do
  f <- atom ctx
  let go acc = do
        t <- peek
        if starts t then atom ctx >>= go . (: acc) else pure (mkApp f (reverse acc))
  go []
  where starts t = case t of
          TName _ -> True; TUpper _ -> True; TLit _ -> True
          TPunct c -> c `elem` "(["; _ -> False

atom :: Ctx -> P (Term ())
atom ctx = do
  t <- peek
  case t of
    TName s | s `elem` ["if", "then", "else", "case", "of", "let", "in", "where", "do"] ->
                failHere ("`" ++ s ++ "` is not supported in proofs")
            | ctxKnown ctx s -> Const s () <$ next
            | otherwise -> Var s <$ next
    TUpper s | ctxKnown ctx s -> Const s () <$ next
             | otherwise -> failHere ("the constructor `" ++ s ++ "` is not known here")
    TLit s -> Const s () <$ next
    TPunct '[' -> next >> listRest
    TPunct '(' -> next >> paren
    TRes "\\" -> failHere "lambda expressions are not supported in proofs"
    _ -> failHere ("expected an expression but found " ++ showTok t)
  where
    cons x xs = App (App (Const ":" ()) x) xs
    nil = Const "[]" ()
    listRest = do
      t <- peek
      if t == TPunct ']' then nil <$ next else do
        x <- exprP ctx
        xs <- more ']'
        pure (foldr cons nil (x : xs))
    more close = do
      t <- peek
      if t == TPunct ',' then next >> ((:) <$> exprP ctx <*> more close) else [] <$ expect (TPunct close)
    commas n = do
      t <- peek
      if t == TPunct ',' then next >> commas (n + 1) else Const (tupleCon n) () <$ expect (TPunct ')')
    paren = do
      t <- peek
      ts <- get
      case (t, map tTok (take 3 ts)) of
        (TPunct ')', _) -> Const "()" () <$ next
        (TPunct ',', _) -> commas (1 :: Int)
        (_, [TOp "-", TLit n, TPunct ')']) | all isDigit n -> Const ('-' : n) () <$ replicateM_ 3 next
        _ -> do
          o <- operator ctx
          case o of
            Just op -> do
              t' <- peek
              if t' == TPunct ')' then Const op () <$ next else
                RSec (Const op ()) <$> exprP ctx <* expect (TPunct ')')
            Nothing -> do
              (xs, trailing) <- items ctx
              e <- resolve ctx xs
              case trailing of
                Just op -> App (Const op ()) e <$ expect (TPunct ')')
                Nothing -> do
                  t' <- peek
                  if t' == TPunct ','
                    then do es <- more ')'
                            pure (mkApp (Const (tupleCon (1 + length es)) ()) (e : es))
                    else e <$ expect (TPunct ')')

-- | A type; a class context before @=>@ is read and ignored.
typeP :: P Type
typeP = do
  t <- arrow
  n <- peek
  if n == TRes "=>" then next >> typeP else pure t
  where
    arrow = do
      a <- foldl1 TApp <$> some1
      t <- peek
      if t == TRes "->" then next >> fn a <$> arrow else pure a
    some1 = do
      a <- tyAtom
      t <- peek
      (a :) <$> (if starts t then some1 else pure [])
    starts t = case t of { TName _ -> True; TUpper _ -> True; TPunct c -> c `elem` "(["; _ -> False }
    tyAtom = do
      t <- peek
      case t of
        TName s -> TVar s <$ next
        TUpper "String" -> listOf (TCon "Char") <$ next
        TUpper s -> TCon s <$ next
        TPunct '[' -> do
          _ <- next
          e <- peek
          if e == TPunct ']' then TCon "[]" <$ next else listOf <$> arrow <* expect (TPunct ']')
        TPunct '(' -> do
          _ <- next
          e <- peek
          case e of
            TPunct ')' -> TCon "()" <$ next
            TRes "->"  -> TCon "->" <$ next <* expect (TPunct ')')
            _ -> do
              a <- arrow
              as <- commaTypes
              pure (if null as then a else foldl TApp (TCon (tupleCon (1 + length as))) (a : as))
        _ -> failHere ("expected a type but found " ++ showTok t)
    commaTypes = do
      t <- peek
      if t == TPunct ',' then next >> ((:) <$> arrow <*> commaTypes) else [] <$ expect (TPunct ')')

--------------------------------------------------------------------------------
-- Printer

showName :: String -> String
showName s | isOpName s = "(" ++ s ++ ")"
           | otherwise  = s

showTerm :: M.Map String Fixity -> Term t -> String
showTerm fixes = go 0
  where
    fixity o = M.findWithDefault (Fixity L 9) o fixes
    paren b s = if b then "(" ++ s ++ ")" else s
    go :: Int -> Term t -> String
    go p t = case t of
      Var x -> x
      Const c _ -> showName c
      RSec (Const o _) e -> "(" ++ o ++ " " ++ go (opPrec o + 1) e ++ ")"
      RSec o e -> "(" ++ go 0 o ++ " " ++ go 0 e ++ ")"
      App (App (Const o _) a) b | isOpName o ->
        let Fixity as q = fixity o
        in paren (p > q) (go (if as == L then q else q + 1) a ++ " " ++ o ++ " " ++ go (if as == R then q else q + 1) b)
      App (Const o _) a | isOpName o -> "(" ++ go (opPrec o + 1) a ++ " " ++ o ++ ")"
      _ | (Const c _, as) <- spine t, take 2 c == "(,", length as == length c - 1 ->
            "(" ++ intercalate ", " (map (go 0) as) ++ ")"
      App f x -> paren (p > 10) (go 10 f ++ " " ++ go 11 x)
    opPrec o = let Fixity _ q = fixity o in q

showType :: Type -> String
showType = go (0 :: Int)
  where
    go p t = case t of
      TVar s -> s
      TMeta n -> "t" ++ show (abs n)
      TCon s -> s
      TApp (TApp (TCon "->") a) b -> paren (p > 0) (go 1 a ++ " -> " ++ go 0 b)
      TApp (TCon "[]") (TCon "Char") -> "String"
      TApp (TCon "[]") a -> "[" ++ go 0 a ++ "]"
      TApp a b -> paren (p > 1) (go 1 a ++ " " ++ go 2 b)
    paren b s = if b then "(" ++ s ++ ")" else s
