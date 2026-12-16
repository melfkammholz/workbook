-- | Checks chains of equations against a theory. Every step must be one use of
--   the rule its reason names, at one place, from left to right or back.
module EqCheck.Check
  ( Diagnostic(..), Status(..), Report(..), checkProof, reportOk ) where

import Control.Monad
import Control.Monad.State.Strict (evalStateT, gets)
import Data.Char (isSpace, toLower)
import Data.List (intercalate, isPrefixOf, nub, sortOn, stripPrefix)
import qualified Data.Map.Strict as M
import Data.Maybe

import EqCheck.Infer
import EqCheck.Syntax
import EqCheck.Theory

data Diagnostic = Diagnostic { dLine :: Int, dCol :: Int, dMessage :: String } deriving (Eq, Show)

data Status = Proven | NotShown | HasErrors | MissingCase String deriving (Eq, Show)

data Report = Report { rDiagnostics :: [Diagnostic], rGoals :: [(String, Status)] } deriving Show

reportOk :: Report -> Bool
reportOk r = null (rDiagnostics r) && all ((== Proven) . snd) (rGoals r)

--------------------------------------------------------------------------------
-- Reading a proof

data Line = Line { lNo :: Int, lCol :: Int, lTerm :: Term (), lReason :: Maybe String }

-- | The chains. A line without @=@ in front starts a new one; a chain with a syntax error is left out.
readChains :: Theory -> String -> ([Diagnostic], [[Line]])
readChains th src = (concat errs, [ls | Just ls <- chains])
  where
    (errs, chains) = unzip (map readChain (split (concatMap classify (attach (zip [1 ..] (lines src))))))
    -- a reason may also stand alone on the line below its term
    attach ((n, l) : (_, c) : rest)
      | not (blank l), not (onlyComment l), "--" `notIn` l, onlyComment c = (n, l ++ " " ++ c) : attach rest
    attach (x : rest) = x : attach rest
    attach [] = []
    blank = all isSpace
    onlyComment = ("--" `isPrefixOf`) . dropWhile isSpace
    a `notIn` s = case tokenize s of { Right (_, Just _) -> False; _ -> not (null a) }
    classify (n, l) = case tokenize l of
      Left p -> [(n, "=" `isPrefixOf` dropWhile isSpace l, Left p)]
      Right (ts, c) -> case map tTok ts of
        [TEnd] -> []
        TRes "=" : _ -> [(n, True, Right (drop 1 ts, c))]
        _ -> [(n, False, Right (ts, c))]
    split [] = []
    split (x : xs) = let (a, b) = span (\(_, cont, _) -> cont) xs in (x : a) : split b
    readChain ls =
      let rs = map readLine ls
          first = case ls of
            (n, True, _) : _ -> [Diagnostic n 1 "a chain must start with a line without `=`"]
            _ -> []
          es = first ++ [d | Left d <- rs]
      in (es, if null es then Just [l | Right l <- rs] else Nothing)
    readLine (n, _, r) = either (\p -> Left (Diagnostic n (pCol p) (pMsg p))) Right $ do
      (ts, c) <- r
      t <- runP (exprP (theoryCtx th) <* oneStep) ts
      when ("_" `elem` vars t) (Left (Problem 1 "`_` cannot be used in a proof: give the variable a name"))
      pure (Line n (case ts of { t' : _ -> tCol t'; [] -> 1 }) (normalize t) (c >>= \x -> if all isSpace x then Nothing else Just x))
    oneStep = do
      t <- peek
      when (t == TRes "=") (failHere "write each step on its own line, starting with `=`")

--------------------------------------------------------------------------------
-- Matching

data Env = Env { eVars :: M.Map String (Term Type), eTypes :: Subst }

-- | The ways to read a term: @x op e@ is also @(op e) x@.
views :: Term t -> [Term t]
views t = t : case t of
  App (App op@(Const o _) x) e | isOpName o -> [App (RSec op e) x]
  _ -> []

-- | Is the second term an instance of the first?
match :: Term Type -> Term Type -> Env -> [Env]
match p t env = case p of
  Var x -> case M.lookup x (eVars env) of
    Just u  -> [env { eTypes = s } | s <- maybeToList (same u t (eTypes env))]
    Nothing -> [env { eVars = M.insert x t (eVars env) }]
  Const c a -> [env { eTypes = s } | Const d b <- [t], c == d, s <- maybeToList (unify a b (eTypes env))]
  RSec o e -> [e2 | RSec o' e' <- [t], e1 <- match o o' env, e2 <- match e e' e1]
  App f x -> [e2 | App g y <- views t, e1 <- match f g env, e2 <- match x y e1]

-- | Equality; types that the proof leaves open may still be chosen.
same :: Term Type -> Term Type -> Subst -> Maybe Subst
same a b s = case (a, b) of
  (Var x, Var y) | x == y -> Just s
  (Const c t, Const d u) | c == d -> unify t u s
  (App f x, App g y) -> same f g s >>= same x y
  (RSec f x, RSec g y) -> same f g s >>= same x y
  _ -> Nothing

data Use = Fine | Blocked deriving (Eq, Ord, Show)

-- | The rule used exactly at the top of the two terms, in either direction.
atRoot :: Subst -> Rule -> Term Type -> Term Type -> [Use]
atRoot s rule a b = one a b ++ one b a
  where
    one from to = [ if any (mayMatch from) (rEarlier rule) then Blocked else Fine
                  | from' <- views from, e <- match (rLeft rule) from' (Env M.empty s), to' <- views to, _ <- match (rRight rule) to' e ]
    -- an earlier equation wins unless a constructor rules it out
    mayMatch t l = case (spine l, spine t) of
      ((Const _ x, ps), (Const _ y, ts)) -> isJust (unify x y s) && not (or (zipWith apart ps ts))
      _ -> False
    apart p t = case (spine p, spine t) of
      ((Const c _, ps), (Const d _, ts)) | isConName c && isConName d -> c /= d || or (zipWith apart ps ts)
      _ -> False

-- | The rule used at exactly one place.
uses :: Subst -> Rule -> Term Type -> Term Type -> [Use]
uses s rule a b = atRoot s rule a b ++ nub (concat
  [ [u | Just s' <- [same f g s], u <- uses s' rule x y] ++ [u | Just s' <- [same x y s], u <- uses s' rule f g]
  | (f, x, g, y) <- parts a b ])

-- | At how many places the rules are used at once, if that explains the step at all.
places :: Subst -> [Rule] -> Term Type -> Term Type -> Maybe Int
places s rules a b
  | isJust (same a b s) = Just 0
  | any (\r -> Fine `elem` atRoot s r a b) rules = Just 1
  | otherwise = listToMaybe (catMaybes [(+) <$> places s rules f g <*> places s rules x y | (f, x, g, y) <- parts a b])

parts :: Term t -> Term t -> [(Term t, Term t, Term t, Term t)]
parts a b = take 1 plain ++ [(o, e, p, d) | (RSec o e, RSec p d) <- [(a, b)]] ++ drop 1 plain
  where plain = [(f, x, g, y) | App f x <- views a, App g y <- views b]

--------------------------------------------------------------------------------
-- Reasons

sourceName :: Source -> String
sourceName src = case src of
  Definition f -> "Definition " ++ showName f
  Law n        -> n

-- | The rules a reason names: @Definition fmap@, @Def. fmap@, @fmap@, or the name of a law.
findRules :: Theory -> String -> [Rule]
findRules th reason = filter (named . rSource) (tRules th)
  where
    clean = unwords . words . map toLower . filter (/= '`')
    r = dropDot (fromMaybe (clean reason) (stripPrefix "by " (clean reason)))
    dropDot s | [_] <- s = s
              | not (null s), last s == '.', (' ' : _) <- dropWhile (/= ' ') s = init s
              | otherwise = s
    bare = fromMaybe r (listToMaybe (mapMaybe (`stripPrefix` r)
             ["definition of ", "definition ", "def. of ", "def of ", "def. ", "def.", "def "]))
    named src = case src of
      Law n        -> clean n == r
      Definition f -> map toLower bare `elem` map (map toLower) [f, showName f]

--------------------------------------------------------------------------------
-- Checking

checkProof :: Theory -> String -> Report
checkProof th src = Report (sortOn (\d -> (dLine d, dCol d)) (syntaxErrors ++ concatMap fst results))
                           [(gName g, status g) | g <- tGoals th]
  where
    (syntaxErrors, chains) = readChains th src
    results = map (checkChain th) chains
    status g = case [(ok, row) | (_, Just (name, ok, row)) <- results, name == gName g] of
      [] -> NotShown
      cs | Just m <- missing -> MissingCase m
         | all fst cs -> Proven
         | otherwise -> HasErrors
        where
          rows = map snd cs
          names = nub (concatMap (map fst) rows)
          matrix = [[fromMaybe (Var "_") (lookup x row) | x <- names] | row <- rows]
          missing = describe names <$> uncovered (tCons th) (length names) matrix
    describe names ps = intercalate ", "
      [ (if "_arg" `isPrefixOf` x then "the argument" else "`" ++ x ++ "`") ++ " = `" ++ showTerm (tFix th) p ++ "`"
      | (x, p) <- zip names ps, p /= Var "_" ]

type Case = (String, Bool, [(String, Term ())])   -- the goal, whether the chain is right, the values of its variables

checkChain :: Theory -> [Line] -> ([Diagnostic], Maybe Case)
checkChain _ [] = ([], Nothing)
checkChain _ [l] = ([Diagnostic (lNo l) (lCol l) "this chain has only one line; the next one must start with `=`"], Nothing)
checkChain th ls@(l0 : _) = case typedLines of
  Left d -> ([d], Nothing)
  Right (ts, s0) ->
    let found = listToMaybe [ (g, e) | g <- tGoals th, a : _ <- [ts], e <- goalMatches g a (last ts) s0 ]
        s = maybe s0 (eTypes . snd) found
        stepErrors
          | shifted = [at l0 "a reason belongs to the line it starts from: it names the step to the next line"]
          | otherwise = catMaybes (zipWith3 (step s) ls ts (drop 1 ts))
    in case found of
      Nothing -> (at (if startsKnown ts s0 then last ls else l0) (noGoal ts s0) : stepErrors, Nothing)
      Just (g, e) ->
        let row = [(x, mapTypes (const ()) t) | (x, t) <- M.toList (eVars e)]
            special = caseProblem row
            errs = stepErrors ++ [at l0 m | Just m <- [special]]
        in (errs, if isJust special then Nothing else Just (gName g, null errs, row))
  where
    fixes = tFix th
    showT t = "`" ++ showTerm fixes t ++ "`"
    at l = Diagnostic (lNo l) (lCol l)
    shifted = isNothing (lReason l0) && all (isJust . lReason) (drop 1 ls)

    typedLines = go emptyInfers Nothing ls []
      where
        go st _ [] acc = Right (reverse acc, iSubst st)
        go st ty (l : rest) acc =
          case evalStateT (one ty l) st of
            Left m -> Left (at l m)
            Right (t, ty', st') -> go st' (Just ty') rest (t : acc)
        one ty l = do
          (t, u) <- infer fixes (tSigs th) (lTerm l)
          forM_ ty $ \w -> unifyM (\x y -> "this line has the type `" ++ showType y ++ "`, but the lines above have the type `" ++ showType x ++ "`") w u
          st <- gets id
          pure (t, u, st)

    -- both sides applied to as many arguments as fit; a law between functions needs at least one
    applied g = [ (extend (gLeft g), extend (gRight g))
                | k <- [min 1 (gArity g) .. gArity g]
                , let extend t = normalize (mkApp t [Var ("_arg" ++ show i) | i <- [1 .. k]]) ]
    goalMatches g a b s =
      [ e2 | (l, r) <- applied g, (x, y) <- [(a, b), (b, a)], e1 <- match l x (Env M.empty s), e2 <- match r y e1 ]

    starts ts s = [ (g, e, r) | g <- tGoals th, (l, r0) <- applied g, (x, r) <- [(l, r0), (r0, l)]
                  , not (isVar x), a : _ <- [ts], e <- match x a (Env M.empty s), all (`M.member` eVars e) (vars r) ]
    isVar t = case t of { Var _ -> True; App (Const _ _) (Var ('_' : _)) -> True; _ -> False }
    startsKnown ts s = not (null (starts ts s))
    noGoal ts s = case starts ts s of
      (g, e, r) : _ -> "this chain starts like \"" ++ gName g ++ "\", but then its last line must be "
                       ++ showT (normalize (replace (eVars e) r))
      [] | any unapplied (tGoals th) -> "this is a law between functions: apply both sides to an argument"
         | otherwise -> "the first and the last line are not the two sides of a law to prove"
      where
        unapplied g = gArity g > 0 && or [ True | a : _ <- [ts], (x, y) <- [(a, last ts), (last ts, a)]
                                              , e1 <- match (gLeft g) x (Env M.empty s), _ <- match (gRight g) y e1 ]
    replace m t = case t of
      Var x -> M.findWithDefault t x m
      App f x -> App (replace m f) (replace m x)
      RSec o e -> RSec (replace m o) (replace m e)
      _ -> t

    -- the values of the variables must be patterns, or the chain shows only a special case
    caseProblem row
      | Just (_, t) <- listToMaybe [p | p@(_, t) <- row, not (isPattern t)] =
          Just ("this shows only a special case: " ++ showT t ++ " should be a variable or a constructor with variables")
      | vs /= nub vs = Just "this shows only a special case: use different names for different variables"
      | otherwise = Nothing
      where vs = concatMap (vars . snd) row
    isPattern t = case spine t of
      (Var _, as) -> null as
      (Const c _, as) -> isConstructor c (length as) && all isPattern as
      _ -> False
    isConstructor c n = tupleCon n == c || maybe False (elem (c, n)) (M.lookup c (tCons th))

    step s l a b = at l <$> case lReason l of
      _ | isJust (same a b s) -> Just "nothing changes from this line to the next"
      Nothing -> Just ("the reason for the step to the next line is missing" ++ suggestion)
      Just reason -> case findRules th reason of
        [] -> Just ("unknown reason \"" ++ reason ++ "\"" ++ (if null suggestion then "; known are: " ++ intercalate ", " (nub (map (sourceName . rSource) (tRules th))) else suggestion))
        rules@(rule : _)
          | Fine `elem` found -> Nothing
          | Blocked `elem` found -> Just (name ++ " cannot be used yet: an equation further up in the definition might match; distinguish the cases first")
          | Just n <- places s rules a b, n > 1 -> Just (name ++ " is used in " ++ show n ++ " places at once; write one line for each")
          | otherwise -> Just (name ++ " does not lead from this line to the next" ++ suggestion ++ unknown)
          where found = concat [uses s r a b | r <- rules]
                name = sourceName (rSource rule)
      where
        fitting = nub [rSource r | r <- tRules th, Fine `elem` uses s r a b]
        suggestion
          | null fitting, Just n <- places s (tRules th) a b, n > 1 = "; these are " ++ show n ++ " steps at once, write one line for each"
          | null fitting = ""
          | otherwise = "; it would be " ++ intercalate " or " (map sourceName fitting)
        unknown = case [v | v <- nub (vars b), v `notElem` vars a] of
          v : _ | null suggestion -> " (`" ++ v ++ "` is new in the next line and not a known function)"
          _ -> ""

-- | Values that no row covers, or nothing if the rows cover everything.
uncovered :: M.Map String [(String, Int)] -> Int -> [[Term ()]] -> Maybe [Term ()]
uncovered _ 0 rows = if null rows then Just [] else Nothing
uncovered cons n rows = case [c | t : _ <- rows, (Const c _, _) <- [spine t]] of
  [] -> (Var "_" :) <$> uncovered cons (n - 1) (map (drop 1) rows)
  c : _ -> listToMaybe (mapMaybe try (fromMaybe [(c, length c - 1)] (M.lookup c cons)))
  where
    try (c, k) = rebuild c k <$> uncovered cons (k + n - 1) (mapMaybe (specialize c k) rows)
    specialize c k row = case row of
      t : ts -> case spine t of
        (Const d _, as) | d == c -> Just (as ++ ts)
                        | otherwise -> Nothing
        _ -> Just (replicate k (Var "_") ++ ts)
      [] -> Nothing
    rebuild c k ps = let (as, rest) = splitAt k ps in mkApp (Const c ()) as : rest

