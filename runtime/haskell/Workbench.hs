-- A GHC-API session for the workbook, exported to JavaScript.
-- Modelled on GHC's testsuite/tests/ghc-api-browser/playground001.hs.
--
--   await wbInit(libdir)
--   ok   = await wbLoad(dir, ghcArgs, target)   -- 1 = loaded, 0 = errors (on stderr)
--   code = await wbExec(input)                  -- 0 = ok, 1 = exception, 2 = did not compile / bad command
--
-- wbExec takes a GHCi statement or one of these commands:
--   :t / :type <expr>     type of an expression
--   :k / :kind <type>     kind of a type; :k! also prints the normalised type
--   :i / :info <name>...  info about names, like GHCi (definition, fixity, instances)
--   :r / :reload          reload the last target; only changed modules are recompiled
--
-- Callers must not overlap calls: one session, used sequentially.
--
-- stdin: every statement gets a fresh stdin whose reads ask JavaScript for the next line
-- (globalThis.wbReadStdin(), a Promise of the line with its newline, or "" at end of input).
-- The Haskell thread waits on the Promise, so the page can answer while the statement runs.
module Workbench () where

import Control.Concurrent.MVar (swapMVar, takeMVar)
import Control.Exception (SomeException, displayException, evaluate, try)
import Control.Monad
import Data.Bits (shiftR, (.&.), (.|.))
import Data.Char (isSpace)
import Data.Coerce
import Data.IORef
import Data.List (dropWhileEnd)
import qualified Data.List.NonEmpty as NE
import GHC
import GHC.Driver.Config.Diagnostic
import GHC.Driver.Env (hsc_units)
import GHC.Driver.Errors
import GHC.Driver.Errors.Types
import GHC.Driver.Monad
import GHC.Driver.Ppr (showSDocForUser)
import GHC.Plugins hiding (try, exprType, typeKind, getNamePprCtx)
import GHC.Types.TyThing.Ppr (pprTyThingInContextLoc)
import GHC.Core.TyCo.Ppr (pprSigmaType)
import qualified GHC.LanguageExtensions as LangExt
import GHC.Wasm.Prim
import Data.Word (Word8)
import Foreign.Marshal.Array (pokeArray)
import qualified GHC.IO.BufferedIO as BIO
import GHC.IO.Buffer (newByteBuffer)
import qualified GHC.IO.Device as Dev
import GHC.IO.Encoding (utf8)
import GHC.IO.Handle.Internals (mkHandle)
import GHC.IO.Handle.Types (Handle (..), HandleType (ReadHandle))
import System.IO
import System.IO.Unsafe (unsafePerformIO)

data St = St {stSession :: Session, stDflags0 :: DynFlags}

state :: IORef (Maybe St)
state = unsafePerformIO (newIORef Nothing)
{-# NOINLINE state #-}

str :: JSString -> IO String
str js = do
  s <- evaluate (fromJSString js)
  length s `seq` freeJSVal (coerce js)
  pure s

inSession :: Ghc a -> IO a
inSession act = do
  Just st <- readIORef state
  reflectGhc act (stSession st)

flushAll :: IO ()
flushAll = hFlush stdout >> hFlush stderr

-- Print GHC errors (SourceError etc.) to stderr instead of aborting.
guarded :: a -> Ghc a -> Ghc a
guarded onErr act = do
  r <- gtry' act
  case r of
    Right x -> pure x
    Left e -> do
      liftIO $ hPutStrLn stderr (displayException e)
      pure onErr
  where
    gtry' :: Ghc b -> Ghc (Either SomeException b)
    gtry' m = Ghc $ \sess -> try (unGhc m sess)

wbInit :: JSString -> IO ()
wbInit js_libdir = defaultErrorHandler defaultFatalMessager defaultFlushOut $ do
  libdir <- str js_libdir
  -- stdout is not a terminal here, so it would be block-buffered: output printed before a
  -- computation hangs would never reach the page.
  hSetBuffering stdout LineBuffering
  session <- Session <$> newIORef undefined
  dflags0 <- flip reflectGhc session $ do
    initGhcMonad (Just libdir)
    df <- getSessionDynFlags
    _ <- setSessionDynFlags
      df { ghcMode = CompManager
         , backend = interpreterBackend
         , ghcLink = LinkInMemory
         , verbosity = 1
         }
    getSessionDynFlags
  writeIORef state (Just (St session dflags0))

-- After a successful load: full top-level scope of every loaded module, like :load in GHCi.
loadAndScope :: Ghc Int
loadAndScope = do
  ok <- load LoadAllTargets
  if failed ok
    then pure 0
    else do
      mods <- getModuleGraph
      let names = [ms_mod m | m <- mgModSummaries mods]
      setContext (IIDecl (simpleImportDecl (mkModuleName "Prelude")) : map IIModule names)
      pure 1

wbLoad :: JSString -> JSString -> JSString -> IO Int
wbLoad js_dir js_args js_target = do
  dir <- str js_dir
  args <- words <$> str js_args
  target <- str js_target
  Just st <- readIORef state
  r <- inSession $ guarded 0 $ do
    setTargets []
    _ <- load LoadAllTargets -- unload the previous program
    _ <- setSessionDynFlags (stDflags0 st)
    logger0 <- getLogger
    (df1, _, warns) <- parseDynamicFlags logger0 (stDflags0 st) (map noLoc args)
    _ <- setSessionDynFlags df1 {importPaths = dir : importPaths df1}
    logger1 <- getLogger
    liftIO $ printOrThrowDiagnostics logger1 (initPrintConfig df1) (initDiagOpts df1) (GhcDriverMessage <$> warns)
    setInteractiveDynFlags (xopt_set df1 LangExt.ExtendedDefaultRules)
    t <- guessTarget (dir ++ "/" ++ target) Nothing Nothing
    setTargets [t]
    loadAndScope
  flushAll
  pure r

-- Print a document the way GHCi does, qualifying names as the current scope requires.
outDoc :: SDoc -> Ghc ()
outDoc d = do
  df <- getSessionDynFlags
  ctx <- getNamePprCtx
  units <- hsc_units <$> getSession
  liftIO $ putStrLn (showSDocForUser df units ctx d)

-- GHCi's pprInfo / showFixity (ghc-bin GHCi.UI).
pprInfo :: (TyThing, Fixity, [ClsInst], [FamInst], SDoc) -> SDoc
pprInfo (thing, fixity, clsInsts, famInsts, docs) =
  docs
    $$ pprTyThingInContextLoc thing
    $$ showFixity
    $$ vcat (map pprInstance clsInsts)
    $$ vcat (map pprFamInst famInsts)
  where
    showFixity
      | fixity /= defaultFixity || isSymOcc (getOccName thing) =
          ppr fixity <+> pprInfixName (getName thing)
      | otherwise = empty

command :: String -> String -> Ghc Int
command cmd arg
  | cmd `elem` ["t", "type"] = do
      ty <- exprType TM_Inst arg
      outDoc (sep [text arg, nest 2 (dcolon <+> pprSigmaType ty)]) >> pure 0
  | cmd `elem` ["k", "kind", "k!", "kind!"] = do
      let norm = last cmd == '!'
      (ty, ki) <- typeKind norm arg
      outDoc (text arg <+> dcolon <+> ppr ki $$ (if norm then equals <+> ppr ty else empty)) >> pure 0
  | cmd `elem` ["i", "info"] = do
      rs <- forM (words arg) $ \n -> do
        names <- NE.toList <$> parseName n
        infos <- forM names $ \nm -> getInfo False nm
        case [i | Just i <- infos] of
          [] -> liftIO (hPutStrLn stderr ("Not in scope: " ++ n)) >> pure 2
          is -> mapM_ (outDoc . pprInfo) is >> pure 0
      pure (if all (== 0) rs then 0 else 2)
  | cmd `elem` ["r", "reload"] = do
      ok <- loadAndScope
      pure (if ok == 1 then 0 else 2)
  | otherwise = liftIO (hPutStrLn stderr ("unknown command ':" ++ cmd ++ "'")) >> pure 2

-- ── stdin from the page

foreign import javascript safe "return globalThis.wbReadStdin()" js_readStdin :: IO JSString

-- The bytes of the last line not read yet.
newtype PageStdin = PageStdin (IORef [Word8])

instance Dev.IODevice PageStdin where
  ready _ _ _ = pure True
  close _ = pure ()
  isTerminal _ = pure True
  isSeekable _ = pure False
  devType _ = pure Dev.Stream
  setEcho _ _ = pure ()
  getEcho _ = pure True
  setRaw _ _ = pure ()

instance Dev.RawIO PageStdin where
  read (PageStdin ref) ptr _ n = do
    pending <- readIORef ref
    bytes <- if null pending then ask else pure pending
    let (now, later) = splitAt n bytes
    writeIORef ref later
    pokeArray ptr now
    pure (length now)
    where
      -- What was printed before the question shows, as in GHCi, whose stdout is unbuffered.
      ask = hFlush stdout >> hFlush stderr >> js_readStdin >>= fmap encodeUtf8 . str
  readNonBlocking d@(PageStdin ref) ptr off n = do
    pending <- readIORef ref
    if null pending then pure Nothing else Just <$> Dev.read d ptr off n
  write _ _ _ _ = ioError (userError "stdin is read-only")
  writeNonBlocking _ _ _ _ = ioError (userError "stdin is read-only")

instance BIO.BufferedIO PageStdin where
  newBuffer _ = newByteBuffer 4096
  fillReadBuffer = BIO.readBuf
  fillReadBuffer0 = BIO.readBufNonBlocking
  flushWriteBuffer _ b = pure b
  flushWriteBuffer0 _ b = pure (0, b)

encodeUtf8 :: String -> [Word8]
encodeUtf8 = concatMap (enc . fromEnum)
  where
    enc c
      | c < 0x80 = [fromIntegral c]
      | c < 0x800 = map fromIntegral [0xC0 .|. shiftR c 6, cont c]
      | c < 0x10000 = map fromIntegral [0xE0 .|. shiftR c 12, cont (shiftR c 6), cont c]
      | otherwise = map fromIntegral [0xF0 .|. shiftR c 18, cont (shiftR c 12), cont (shiftR c 6), cont c]
    cont c = 0x80 .|. (c .&. 0x3F)

-- A fresh stdin for every statement: what the last one left unread, or its end of input, is gone.
resetStdin :: IO ()
resetStdin = do
  ref <- newIORef []
  fresh <- mkHandle (PageStdin ref) "<stdin>" ReadHandle True (Just utf8) nativeNewlineMode Nothing Nothing
  case (fresh, stdin) of
    (FileHandle _ new, FileHandle _ old) -> takeMVar new >>= void . swapMVar old
    _ -> pure ()

wbExec :: JSString -> IO Int
wbExec js_input = do
  input <- dropWhileEnd isSpace . dropWhile isSpace <$> str js_input
  resetStdin
  r <- inSession $ guarded 2 $ case input of
    ':' : rest -> let (cmd, arg) = break isSpace rest in command cmd (dropWhile isSpace arg)
    stmt -> do
      res <- execStmt stmt execOptions
      case res of
        ExecComplete (Right _) _ -> pure 0
        ExecComplete (Left e) _ -> liftIO (hPutStrLn stderr ("*** Exception: " ++ displayException e)) >> pure 1
        ExecBreak {} -> pure 1
  flushAll
  pure r

foreign export javascript "wbInit" wbInit :: JSString -> IO ()
foreign export javascript "wbLoad" wbLoad :: JSString -> JSString -> JSString -> IO Int
foreign export javascript "wbExec" wbExec :: JSString -> IO Int
