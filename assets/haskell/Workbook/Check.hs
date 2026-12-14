{-# LANGUAGE ScopedTypeVariables, NoOverloadedStrings #-}
{-# OPTIONS_GHC -Wno-overlapping-patterns #-}
-- | A minimal test harness for workbook exercises.
--
-- An exercise's check program is an ordinary Haskell file with a @main@:
--
-- > import Workbook.Check
-- > import MyModule
-- >
-- > main :: IO ()
-- > main = runChecks
-- >   [ eq "square of 3" (square 3) 9
-- >   , prop "square is non-negative" (\x -> square x >= (0 :: Int))
-- >   ]
--
-- Every check reports @pass@, @fail@ (wrong answer, with a counterexample or
-- expected/actual) or @error@ (the student's code threw, e.g. it is still
-- @undefined@). Results are printed as marked JSON lines that the workbook
-- server turns into structured feedback; anything the student's code prints
-- is kept apart from them.
module Workbook.Check
  ( Check
  , runChecks
  , check
  , checkIO
  , checkIOMsg
  , eq
  , approx
  , prop
  , (~=)
  , named
  , sourceFile
  , definitionTokens
  , module Test.QuickCheck
  ) where

import Control.Exception
import Data.Char (isAlphaNum, isSpace, ord)
import Data.List (isInfixOf, isPrefixOf)
import Numeric (showHex)
import System.IO
import System.Timeout (timeout)
import Test.QuickCheck

data Outcome = Pass | Fail String | Err String | TimedOut

-- | A single named check.
data Check = Check String (IO Outcome)

-- | Give a check a different name.
named :: String -> Check -> Check
named n (Check _ io) = Check n io

-- | A boolean check.
check :: String -> Bool -> Check
check name b = Check name (pure (if b then Pass else Fail "evaluated to False"))

-- | A boolean check that needs IO (e.g. to count evaluation steps).
checkIO :: String -> IO Bool -> Check
checkIO name io = Check name $ do
  b <- io
  pure (if b then Pass else Fail "evaluated to False")

-- | Like 'checkIO', but explains a failure: @Nothing@ passes, @Just why@ fails
-- with @why@ as the message (e.g. the console session, see "Workbook.Console").
checkIOMsg :: String -> IO (Maybe String) -> Check
checkIOMsg name io = Check name $ maybe Pass Fail <$> io

-- | The text of one of the student's files, by its path in the exercise (e.g.
-- @"BlackJack.hs"@). For checks of how something is written, with
-- 'definitionTokens'.
sourceFile :: FilePath -> IO String
sourceFile path = do
  r <- try (readFile' ("/tmp/work/" ++ path))
  case r of
    Right text -> pure text
    Left (_ :: IOException) -> readFile' path -- outside the workbook: the current directory

-- | @definitionTokens name source@: the tokens of the top-level definition of
-- @name@ in a Haskell source text, its equations with their @where@ parts but
-- not its type signature. Comments, string and character literals are left
-- out, so @"do" \`elem\` definitionTokens "f" src@ asks whether @f@ is written
-- with @do@. Operators are tokens too (@">>="@).
definitionTokens :: String -> String -> [String]
definitionTokens name = concatMap lexLine . definitionLines . lines . uncomment
  where
    definitionLines ls = case break starts ls of
      ([], []) -> []
      (_, []) -> []
      (_, l : rest) -> let (body, more) = span indented rest in l : body ++ definitionLines more
    starts l = case lexLine l of
      t : t2 : _ -> t == name && t2 /= "::" && t2 /= ","
      [t] -> t == name
      [] -> False
    indented l = all isSpace l || take 1 l == " " || take 1 l == "\t"
    lexLine l = case l of
      [] -> []
      c : cs
        | isSpace c -> lexLine cs
        | isIdent c -> let (t, rest) = span isIdent l in t : lexLine rest
        | isSym c -> let (t, rest) = span isSym l in t : lexLine rest
        | otherwise -> [c] : lexLine cs
    isIdent c = isAlphaNum c || c == '_' || c == '\''
    isSym c = c `elem` "!#$%&*+./<=>?@\\^|-~:"

-- | Blanks out comments, string literals and character literals, keeping the
-- lines as they are.
uncomment :: String -> String
uncomment = go Nothing
  where
    go :: Maybe Char -> String -> String
    go _ [] = []
    go _ ('{' : '-' : s) = block (1 :: Int) s
    go p ('-' : '-' : s)
      | not (maybe False isSym p) && all (== '-') (takeWhile (not . isSpace) (takeWhile isSym' s)) =
          let (_, rest) = break (== '\n') s in go Nothing rest
    go _ ('"' : s) = ' ' : str s
    go p ('\'' : s)
      | not (maybe False isWord p), Just rest <- charLit s = ' ' : go Nothing rest
    go _ (c : s) = c : go (Just c) s
    block _ [] = []
    block n ('-' : '}' : s) = if n == 1 then ' ' : go Nothing s else block (n - 1) s
    block n ('{' : '-' : s) = block (n + 1) s
    block n (c : s) = (if c == '\n' then '\n' else ' ') : block n s
    str [] = []
    str ('\\' : _ : s) = str s
    str ('"' : s) = ' ' : go Nothing s
    str ('\n' : s) = '\n' : go Nothing s
    str (_ : s) = str s
    -- 'x', '\n', '\'' and the like; Nothing for a prime in a name.
    charLit ('\\' : '\'' : '\'' : rest) = Just rest
    charLit ('\\' : s) = case break (== '\'') s of
      (e, _ : rest) | length e <= 6 -> Just rest
      _ -> Nothing
    charLit (_ : '\'' : rest) = Just rest
    charLit _ = Nothing
    isWord c = isAlphaNum c || c == '_' || c == '\''
    isSym c = c `elem` "!#$%&*+./<=>?@\\^|~:"
    isSym' c = c `elem` "!#$%&*+./<=>?@\\^|-~:"

-- | @eq name actual expected@ compares with '=='.
eq :: (Eq a, Show a) => String -> a -> a -> Check
eq name actual expected = Check name $ do
  ok <- evaluate (actual == expected)
  if ok
    then pure Pass
    else do
      a <- evaluate (forceString (show actual))
      e <- evaluate (forceString (show expected))
      pure (Fail ("expected " ++ e ++ "\n but got " ++ a))

-- | @approx name actual expected@ compares doubles with a relative tolerance.
approx :: String -> Double -> Double -> Check
approx name actual expected = Check name $ do
  ok <- evaluate (actual ~= expected)
  if ok
    then pure Pass
    else do
      a <- evaluate (forceString (show actual))
      e <- evaluate (forceString (show expected))
      pure (Fail ("expected " ++ e ++ "\n but got " ++ a))

infix 4 ~=

-- | Approximate equality for use inside properties.
(~=) :: Double -> Double -> Bool
a ~= b
  | isNaN a || isNaN b = isNaN a && isNaN b
  | isInfinite a || isInfinite b = a == b
  | otherwise = abs (a - b) <= 1e-6 * max 1 (max (abs a) (abs b))

-- | A QuickCheck property (200 random cases).
prop :: Testable p => String -> p -> Check
prop name p = Check name $ do
  r <- quickCheckWithResult stdArgs {chatty = False, maxSuccess = 200, maxShrinks = 50} p
  pure $ case r of
    Success {} -> Pass
    Failure {output = o}
      | notImplemented o -> Err notImplementedMsg
      | otherwise -> Fail (trim o)
    GaveUp {} -> Err "gave up: too many generated cases were discarded"
    NoExpectedFailure {} -> Err "expected the property to fail, but it passed"
    _ -> Err "the property could not be evaluated"
  where
    trim = unwords' . filter (not . ("*** " `isPrefixOf`)) . lines
    unwords' = foldr (\l acc -> if null acc then l else l ++ "\n" ++ acc) ""

-- | Run all checks, one result line each, with a per-check time limit.
runChecks :: [Check] -> IO ()
runChecks cs = do
  hSetEncoding stdout utf8
  hSetBuffering stdout LineBuffering
  mapM_ run cs
  where
    run (Check name io) = do
      r <- try (timeout 5000000 (io >>= forceOutcome))
      emit name $ case r of
        Right (Just o) -> o
        Right Nothing -> TimedOut
        Left (e :: SomeException) -> classify e
    forceOutcome o = case o of
      Pass -> pure o
      Fail m -> evaluate (forceString m) >> pure o
      Err m -> evaluate (forceString m) >> pure o
      TimedOut -> pure o
    emit name o = do
      let (status, msg) = case o of
            Pass -> ("pass", "")
            Fail m -> ("fail", m)
            Err m -> ("error", m)
            TimedOut -> ("timeout", "took longer than 5 seconds (infinite loop?)")
      -- Leading newline: the student's code may have printed without one.
      putStrLn ""
      putStrLn ("@@WB@@" ++ json name status msg)
      hFlush stdout
    classify :: SomeException -> Outcome
    classify e =
      let msg = takeWhile' (displayException e)
       in if notImplemented msg then Err notImplementedMsg else Err msg
    takeWhile' = unlinesTrim . takeWhile (not . ("CallStack" `isPrefixOf`)) . lines
    unlinesTrim ls = foldr (\l acc -> if null acc then l else l ++ "\n" ++ acc) "" ls

-- | Did the student's code hit a stub (@undefined@ or a missing instance method)?
notImplemented :: String -> Bool
notImplemented msg = "No instance nor default method" `isInfixOf` msg || "Prelude.undefined" `isInfixOf` msg

notImplementedMsg :: String
notImplementedMsg = "not implemented yet (the code still evaluates to `undefined` or a missing method)"

-- Forces every character so exceptions inside 'show' surface here.
forceString :: String -> String
forceString s = length s `seq` s

json :: String -> String -> String -> String
json name status msg =
  "{\"name\":" ++ str name ++ ",\"status\":" ++ str status ++ ",\"message\":" ++ str msg ++ "}"
  where
    str s = "\"" ++ concatMap esc s ++ "\""
    esc c = case c of
      '"' -> "\\\""
      '\\' -> "\\\\"
      '\n' -> "\\n"
      '\r' -> "\\r"
      '\t' -> "\\t"
      _ | ord c < 0x20 -> "\\u" ++ replicate (4 - length (showHex (ord c) "")) '0' ++ showHex (ord c) ""
        | otherwise -> [c]
