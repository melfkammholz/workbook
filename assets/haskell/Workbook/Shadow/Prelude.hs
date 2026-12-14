{-# LANGUAGE NoImplicitPrelude, PackageImports #-}
-- | Test-only Prelude: base's, with the console functions of
-- "Workbook.Console". Loaded as @Prelude.hs@ only in test runs whose check
-- imports "Workbook.Console"; see there.
module Prelude (module P, module Workbook.Console) where

import "base" Prelude as P hiding (getChar, getContents, getLine, interact, print, putChar, putStr, putStrLn, readLn)
import Workbook.Console (getChar, getContents, getLine, interact, print, putChar, putStr, putStrLn, readLn)
