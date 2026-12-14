{-# LANGUAGE NoImplicitPrelude, PackageImports #-}
-- | Test-only System.IO: base's, with the console functions of
-- "Workbook.Console". Loaded as @System/IO.hs@ only in test runs whose check
-- imports "Workbook.Console"; see there.
module System.IO (module B, module Workbook.Console) where

import "base" System.IO as B hiding
  ( getChar, getContents, getContents', getLine, interact, isEOF, print, putChar, putStr, putStrLn, readLn
  , hGetChar, hGetContents, hGetContents', hGetLine, hIsEOF, hLookAhead, hPrint, hPutChar, hPutStr, hPutStrLn
  , hReady, hWaitForInput )
import Workbook.Console
  ( getChar, getContents, getContents', getLine, interact, isEOF, print, putChar, putStr, putStrLn, readLn
  , hGetChar, hGetContents, hGetContents', hGetLine, hIsEOF, hLookAhead, hPrint, hPutChar, hPutStr, hPutStrLn
  , hReady, hWaitForInput )
