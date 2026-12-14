{-# LANGUAGE NoImplicitPrelude, PackageImports, NoOverloadedStrings #-}
-- | Scripted console input and recorded output for testing IO programs.
--
-- A check program that imports this module runs the student's code with a
-- test-only @Prelude@ and @System.IO@ (in @Workbook/Shadow@), whose console
-- functions are the ones below. The student writes ordinary 'IO' code and
-- never sees them: the REPL and other checks use the real ones.
--
-- Outside 'withConsole' they use the real console. Inside, they read the
-- given input and record the output:
--
-- > import Workbook.Check
-- > import Workbook.Console
-- > import Greeter (greet)
-- >
-- > main :: IO ()
-- > main = runChecks
-- >   [ checkIO "greets by name" $ do
-- >       (_, out) <- withConsole "Ada\n" greet
-- >       pure ("Hello, Ada!" `isInfixOf` out)
-- >   ]
--
-- When the input runs out, reading stops the program as an end of file does
-- on a real console: 'withConsole' then returns 'Nothing' as its result. A
-- program that loops forever as long as there is input (\"Play again?\") can
-- so be tested to its end. A program that never ends (it prints forever) is
-- tested with 'withConsoleUpTo', which stops it after some lines of output.
-- Inside, 'threadDelay' does not wait, so pauses cost a test no time.
module Workbook.Console
  ( withConsole
  , transcript
  , withConsoleUpTo
  , transcriptUpTo
    -- * The replacements (re-exported by the shadow modules)
  , getChar
  , getLine
  , getContents
  , getContents'
  , interact
  , readLn
  , isEOF
  , putChar
  , putStr
  , putStrLn
  , print
  , hGetChar
  , hGetLine
  , hGetContents
  , hGetContents'
  , hIsEOF
  , hReady
  , hWaitForInput
  , hLookAhead
  , hPutChar
  , hPutStr
  , hPutStrLn
  , hPrint
  , threadDelay
  ) where

import "base" Prelude hiding (getChar, getContents, getLine, interact, print, putChar, putStr, putStrLn, readLn)
import qualified "base" Prelude as B
import qualified "base" Control.Concurrent as C
import "base" Control.Exception (Exception, SomeException, evaluate, fromException, onException, throwIO, try)
import "base" Data.IORef
import "base" System.IO (Handle, stdin, stdout)
import qualified "base" System.IO as B
import "base" System.IO.Error (ioeGetErrorType, isEOFErrorType, mkIOError, eofErrorType)
import "base" System.IO.Unsafe (unsafePerformIO)

-- | The scripted console: the input still to read, the session so far,
-- newest first, and how many more lines it may print. 'Nothing': the real
-- console.
data Script = Script {input :: String, session :: [Event], linesLeft :: Maybe Int}

data Event = Out String | In String

console :: IORef (Maybe Script)
console = unsafePerformIO (newIORef Nothing)
{-# NOINLINE console #-}

-- | @withConsole input action@ runs the action with @input@ as its console
-- input and returns its result (@Nothing@ if it stopped because the input
-- ran out) and everything it printed.
withConsole :: String -> IO a -> IO (Maybe a, String)
withConsole = withConsoleIn Nothing

-- | Like 'withConsole', but stops the program once it has printed this many
-- lines (the result is then 'Nothing'): for programs that never end.
withConsoleUpTo :: Int -> String -> IO a -> IO (Maybe a, String)
withConsoleUpTo n = withConsoleIn (Just n)

withConsoleIn :: Maybe Int -> String -> IO a -> IO (Maybe a, String)
withConsoleIn lim inp act = do
  (r, events) <- scripted lim inp act
  pure (r, concat [s | Out s <- events])

-- | Like 'withConsole', but returns the session as a console shows it: the
-- output with the input that was read in between, as if typed. For messages
-- that show the student what happened.
transcript :: String -> IO a -> IO (Maybe a, String)
transcript = transcriptIn Nothing

-- | 'transcript' with the line limit of 'withConsoleUpTo'.
transcriptUpTo :: Int -> String -> IO a -> IO (Maybe a, String)
transcriptUpTo n = transcriptIn (Just n)

transcriptIn :: Maybe Int -> String -> IO a -> IO (Maybe a, String)
transcriptIn lim inp act = do
  (r, events) <- scripted lim inp act
  pure (r, concatMap (\e -> case e of Out s -> s; In s -> s) events)

-- | Thrown when a program has printed all the lines it may.
data OutputLimit = OutputLimit deriving Show

instance Exception OutputLimit

scripted :: Maybe Int -> String -> IO a -> IO (Maybe a, [Event])
scripted lim inp act = do
  writeIORef console (Just (Script inp [] lim))
  r <- try (act >>= evaluate) `onException` writeIORef console Nothing
  s <- readIORef console
  writeIORef console Nothing
  let events = maybe [] (reverse . session) s
  case r of
    Right a -> pure (Just a, events)
    Left e
      | stops e -> pure (Nothing, events)
      | otherwise -> throwIO e
  where
    stops :: SomeException -> Bool
    stops e = case fromException e of
      Just OutputLimit -> True
      Nothing -> maybe False (isEOFErrorType . ioeGetErrorType) (fromException e)

-- Input -----------------------------------------------------------------------

-- | Reads from the script, or calls @real@ on the real console.
-- @f@ gets the input and returns the result, the input it used and the rest.
reading :: IO a -> (String -> IO (a, String, String)) -> IO a
reading real f = do
  c <- readIORef console
  case c of
    Nothing -> real
    Just sc@(Script inp ev _) -> do
      (a, used, rest) <- f inp
      writeIORef console (Just sc {input = rest, session = if null used then ev else In used : ev})
      pure a

eof :: String -> IO a
eof fun = ioError (mkIOError eofErrorType fun (Just stdin) Nothing)

getChar :: IO Char
getChar = reading B.getChar $ \inp -> case inp of
  [] -> eof "Prelude.getChar"
  c : rest -> pure (c, [c], rest)

getLine :: IO String
getLine = reading B.getLine $ \inp -> case inp of
  [] -> eof "Prelude.getLine"
  _ -> let (l, rest) = break (== '\n') inp
        in pure (l, l ++ take 1 rest, drop 1 rest)

getContents :: IO String
getContents = reading B.getContents $ \inp -> pure (inp, inp, "")

getContents' :: IO String
getContents' = getContents

interact :: (String -> String) -> IO ()
interact f = getContents >>= putStr . f

readLn :: Read a => IO a
readLn = getLine >>= readIO

isEOF :: IO Bool
isEOF = reading B.isEOF $ \inp -> pure (null inp, "", inp)

onStdin :: (Handle -> IO a) -> IO a -> Handle -> IO a
onStdin real scriptedOne h = if h == stdin then scriptedOne else real h

hGetChar :: Handle -> IO Char
hGetChar = onStdin B.hGetChar getChar

hGetLine :: Handle -> IO String
hGetLine = onStdin B.hGetLine getLine

hGetContents :: Handle -> IO String
hGetContents = onStdin B.hGetContents getContents

hGetContents' :: Handle -> IO String
hGetContents' = onStdin B.hGetContents' getContents

hIsEOF :: Handle -> IO Bool
hIsEOF = onStdin B.hIsEOF isEOF

hReady :: Handle -> IO Bool
hReady = onStdin B.hReady (not <$> isEOF)

hWaitForInput :: Handle -> Int -> IO Bool
hWaitForInput h t = onStdin (`B.hWaitForInput` t) (not <$> isEOF) h

hLookAhead :: Handle -> IO Char
hLookAhead = onStdin B.hLookAhead $ reading (B.hLookAhead stdin) $ \inp -> case inp of
  [] -> eof "GHC.IO.Handle.hLookAhead"
  c : _ -> pure (c, "", inp)

-- Output ----------------------------------------------------------------------

putStr :: String -> IO ()
putStr s = do
  c <- readIORef console
  case c of
    Nothing -> B.putStr s
    Just sc -> do
      -- Forced first, so an exception in it leaves the session as it was.
      _ <- evaluate (length s)
      case linesLeft sc of
        Nothing -> writeIORef console (Just sc {session = Out s : session sc})
        Just n -> do
          -- Keeps the output up to the last line it may print, then stops.
          let (keep, over) = upTo n s
              left = n - length (filter (== '\n') keep)
          writeIORef console (Just sc {session = Out keep : session sc, linesLeft = Just left})
          if over || left <= 0 then throwIO OutputLimit else pure ()

-- | The longest prefix with at most @n@ newlines, and whether it is shorter
-- than the string.
upTo :: Int -> String -> (String, Bool)
upTo _ [] = ([], False)
upTo n (c : cs)
  | n <= 0 = ([], True)
  | c == '\n' = let (k, o) = upTo (n - 1) cs in (c : k, o)
  | otherwise = let (k, o) = upTo n cs in (c : k, o)

putChar :: Char -> IO ()
putChar c = putStr [c]

putStrLn :: String -> IO ()
putStrLn s = putStr (s ++ "\n")

print :: Show a => a -> IO ()
print = putStrLn . show

onStdout :: (Handle -> a -> IO ()) -> (a -> IO ()) -> Handle -> a -> IO ()
onStdout real scriptedOne h = if h == stdout then scriptedOne else real h

hPutChar :: Handle -> Char -> IO ()
hPutChar = onStdout B.hPutChar putChar

hPutStr :: Handle -> String -> IO ()
hPutStr = onStdout B.hPutStr putStr

hPutStrLn :: Handle -> String -> IO ()
hPutStrLn = onStdout B.hPutStrLn putStrLn

hPrint :: Show a => Handle -> a -> IO ()
hPrint = onStdout B.hPrint print

-- Pauses ----------------------------------------------------------------------

-- | Waits as "Control.Concurrent"'s does, but not inside 'withConsole'.
threadDelay :: Int -> IO ()
threadDelay n = do
  c <- readIORef console
  case c of
    Nothing -> C.threadDelay n
    Just _ -> C.yield
