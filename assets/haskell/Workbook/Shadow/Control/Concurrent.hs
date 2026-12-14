{-# LANGUAGE PackageImports #-}
-- | Test-only Control.Concurrent: base's, with the 'threadDelay' of
-- "Workbook.Console", which does not wait inside 'withConsole'. Loaded as
-- @Control/Concurrent.hs@ only in test runs whose check imports
-- "Workbook.Console"; see there.
module Control.Concurrent (module B, threadDelay) where

import "base" Control.Concurrent as B hiding (threadDelay)
import Workbook.Console (threadDelay)
