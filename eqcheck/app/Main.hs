-- | @eqcheck [--json] THEORY.eqt PROOF.eq@. Exit status: 0 = everything is proven, 1 = not yet, 2 = bad theory or usage.
module Main (main) where

import Control.Monad
import Data.Char (ord)
import Data.List (intercalate)
import Numeric (showHex)
import System.Environment (getArgs)
import System.Exit
import System.IO

import EqCheck.Check
import EqCheck.Syntax (Problem(..))
import EqCheck.Theory

main :: IO ()
main = do
  mapM_ (`hSetEncoding` utf8) [stdin, stdout, stderr]
  args <- getArgs
  case args of
    ["--json", t, p] -> run True t p
    [t, p] -> run False t p
    _ -> hPutStrLn stderr "usage: eqcheck [--json] THEORY.eqt PROOF.eq   (PROOF.eq can be - for standard input)" >> exitWith (ExitFailure 2)

run :: Bool -> FilePath -> FilePath -> IO ()
run json t p = do
  theory <- readUtf8 t
  proof <- if p == "-" then getContents else readUtf8 p
  case parseTheory theory of
    Left (n, e) -> do
      if json then putStrLn (object [("theoryError", problem n (pCol e) (pMsg e))])
              else hPutStrLn stderr (place t n (pCol e) ++ pMsg e)
      exitWith (ExitFailure 2)
    Right th -> do
      let r = checkProof th proof
      if json
        then putStrLn (object
          [ ("diagnostics", list [problem (dLine d) (dCol d) (dMessage d) | d <- rDiagnostics r])
          , ("goals", list [object (("name", string g) : statusFields s) | (g, s) <- rGoals r]) ])
        else do
          forM_ (rDiagnostics r) $ \d -> putStrLn (place p (dLine d) (dCol d) ++ dMessage d)
          forM_ (rGoals r) $ \(g, s) -> putStrLn (g ++ ": " ++ status s)
      exitWith (if reportOk r then ExitSuccess else ExitFailure 1)
  where
    place f l c = f ++ ":" ++ show l ++ ":" ++ show c ++ ": error: "
    status s = case s of
      Proven -> "proven"
      NotShown -> "not shown yet"
      HasErrors -> "has errors"
      MissingCase m -> "the case " ++ m ++ " is missing"
    statusFields s = case s of
      Proven -> [("status", string "proven")]
      NotShown -> [("status", string "open")]
      HasErrors -> [("status", string "errors")]
      MissingCase m -> [("status", string "missing-case"), ("case", string m)]
    problem l c m = object [("line", show l), ("column", show c), ("message", string m)]

-- A little JSON.
object :: [(String, String)] -> String
object fs = "{" ++ intercalate "," [string k ++ ":" ++ v | (k, v) <- fs] ++ "}"

list :: [String] -> String
list xs = "[" ++ intercalate "," xs ++ "]"

string :: String -> String
string s = "\"" ++ concatMap esc s ++ "\""
  where
    esc c | c `elem` "\"\\" = ['\\', c]
          | c < ' ' = "\\u" ++ replicate (4 - length (showHex (ord c) "")) '0' ++ showHex (ord c) ""
          | otherwise = [c]

readUtf8 :: FilePath -> IO String
readUtf8 path = do
  h <- openFile path ReadMode
  hSetEncoding h utf8
  hGetContents h
