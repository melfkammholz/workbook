-- | The sample proofs must pass; broken variants must fail with the right message.
module Main (main) where

import Control.Monad
import Data.List (isInfixOf)
import System.Exit

import EqCheck.Check
import EqCheck.Syntax (Problem(..))
import EqCheck.Theory

data Expect = Ok | Err Int String | Goal' String Status

main :: IO ()
main = do
  zips <- theory "examples/zip-list.eqt"
  res <- theory "examples/result.eqt"
  zipProof <- readFile "examples/zip-list.eq"
  resProof <- readFile "examples/result.eq"
  let complete = [ ("sample " ++ n, reportOk (checkProof t p)) | (n, t, p) <- [("zip-list", zips, zipProof), ("result", res, resProof)] ]
      -- leaving out any reason or any inner line must be noticed
      mutants = [ (n ++ " without line " ++ show i, not (reportOk (checkProof t (unlines (take (i - 1) ls ++ drop i ls)))))
                | (n, t, p) <- [("zip-list", zips, zipProof), ("result", res, resProof)]
                , let ls = lines p, (i, l) <- zip [1 ..] ls, take 1 l == "=" ]
      cases = [ (n, holds e (checkProof t (unlines p))) | (n, t, p, e) <- table zips res ]
      theories = [ (n, either (isInfixOf m . pMsg . snd) (const False) (parseTheory (unlines s))) | (n, s, m) <- badTheories ]
      results = complete ++ mutants ++ cases ++ theories
  forM_ results $ \(n, ok) -> unless ok (putStrLn ("FAILED: " ++ n))
  forM_ (table zips res) $ \(n, t, p, e) -> unless (holds e (checkProof t (unlines p))) (print (n, checkProof t (unlines p)))
  putStrLn (show (length (filter snd results)) ++ " of " ++ show (length results) ++ " passed")
  unless (all snd results) exitFailure
  where
    theory f = readFile f >>= either (\e -> print e >> exitFailure) pure . parseTheory
    holds e r = case e of
      Ok -> null (rDiagnostics r)
      Err l m -> any (\d -> dLine d == l && m `isInfixOf` dMessage d) (rDiagnostics r)
      Goal' g s -> lookup g (rGoals r) == Just s

table :: Theory -> Theory -> [(String, Theory, [String], Expect)]
table z r =
  [ ("other names, short reasons", z, ["fmap id (ZipList ys) -- by def. of `fmap`", "= ZipList (map id ys) -- IDENTITY law  for lists", "= ZipList (id ys) -- id", "= ZipList ys -- id", "= id (ZipList ys)"], Goal' "Functor identity" Proven)
  , ("from right to left", z, ["id (ZipList ys) -- id", "= ZipList ys -- id", "= ZipList (id ys) -- Identity law for lists", "= ZipList (map id ys) -- Definition fmap", "= fmap id (ZipList ys)"], Goal' "Functor identity" Proven)
  , ("reason on its own line", z, ["fmap id (ZipList xs)", "-- fmap", "= ZipList (map id xs)"], Goal' "Functor identity" NotShown)
  , ("missing reason", z, ["fmap id (ZipList xs)", "= ZipList (map id xs)"], Err 1 "is missing; it would be Definition fmap")
  , ("wrong reason", z, ["pure f <*> pure x -- Lemma 1", "= ZipList (repeat f) <*> pure x"], Err 1 "Lemma 1 does not lead from this line to the next; it would be Definition pure")
  , ("unknown reason", z, ["pure f -- magic", "= ZipList (repeat f)"], Err 1 "unknown reason \"magic\"")
  , ("two places", z, ["pure f <*> pure x -- pure", "= ZipList (repeat f) <*> ZipList (repeat x)"], Err 1 "2 places")
  , ("two rules", z, ["ZipList (id xs) <*> id v -- fmap", "= ZipList xs <*> v"], Err 1 "2 steps at once")
  , ("the same line twice", z, ["id x -- id", "= id x"], Err 1 "nothing changes")
  , ("wrong term", z, ["fmap id (ZipList xs) -- fmap", "= ZipList (map xs id)"], Err 2 "is needed here")
  , ("fmap on lists is not fmap on ZipList", z, ["ZipList (fmap id xs) -- fmap", "= ZipList (map id xs)"], Err 1 "does not lead")
  , ("type error", z, ["ZipList xs <*> xs -- pure", "= ZipList xs"], Err 1 "has the type")
  , ("line of another type", z, ["ZipList xs -- id", "= xs"], Err 2 "the lines above have the type")
  , ("nested steps", z, ["id (ZipList (id xs)) -- id", "= ZipList xs"], Err 1 "does not lead")
  , ("section", z, ["ZipList (map ($ y) fs) -- Lemma 4", "= ZipList (zipWith ($) fs (repeat y))"], Goal' "Interchange" NotShown)
  , ("missing case", r, ["fmap id (Success x) -- fmap", "= Success (id x) -- id", "= Success x -- id", "= id (Success x)"], Goal' "Functor identity" (MissingCase "the argument = `Failure _`"))
  , ("special case", r, ["fmap id (Failure \"e\") -- fmap", "= Failure \"e\" -- id", "= id (Failure \"e\")"], Err 1 "special case")
  , ("same variable twice", z, ["(fmap f . fmap f) (ZipList xs) -- (.)", "= fmap f (fmap f (ZipList xs)) -- fmap", "= fmap f (ZipList (map f xs)) -- fmap", "= ZipList (map f (map f xs)) -- (.)", "= ZipList ((map f . map f) xs) -- Composition law for lists", "= ZipList (map (f . f) xs) -- fmap", "= fmap (f . f) (ZipList xs)"], Goal' "Functor composition" NotShown)
  , ("first equation might match", r, ["u <*> Failure s -- (<*>)", "= Failure s"], Err 1 "distinguish the cases first")
  , ("reasons shifted by a line", z, ["fmap id (ZipList xs)", "= ZipList (map id xs) -- fmap", "= ZipList (id xs) -- Identity law for lists"], Err 1 "belongs to the line it starts from")
  , ("wrong last line", z, ["fmap id (ZipList xs) -- fmap", "= ZipList (map id xs)"], Err 2 "must be `id (ZipList xs)`")
  , ("starts with =", z, ["= ZipList xs"], Err 1 "must start")
  , ("lambda", z, ["(\\x -> x) y -- id", "= y"], Err 1 "lambda")
  , ("one line", z, ["ZipList xs"], Err 1 "only one line")
  , ("empty", z, [], Goal' "Homomorphism" NotShown)
  ]

badTheories :: [(String, [String], String)]
badTheories =
  [ ("no goal", ["id :: a -> a"], "no `prove`")
  , ("unbound", ["id :: a -> a", "define", "  id x = y", "prove \"p\"", "  id x = x"], "not bound")
  , ("ill-typed", ["id :: a -> a", "law \"l\"", "  id id = \"a\""], "types")
  ]
