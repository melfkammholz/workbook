-- | Type inference. Every occurrence of a constant gets its own type, so that
--   @fmap@ on lists and @fmap@ on another functor are different things.
module EqCheck.Infer
  ( Subst, Sigs, Infer, Infers(..), emptyInfers, infer, unifyM, lookupConst
  , unify, zonk, zonkTerm, instantiate, mapTypes, metas
  ) where

import Control.Monad.State.Strict
import Data.Char (isDigit)
import qualified Data.IntMap.Strict as I
import Data.List (nub)
import qualified Data.Map.Strict as M

import EqCheck.Syntax

type Subst = I.IntMap Type
type Sigs = M.Map String Type

data Infers = Infers { iNext :: Int, iSubst :: Subst, iVars :: M.Map String Type }

emptyInfers :: Infers
emptyInfers = Infers 0 I.empty M.empty

type Infer = StateT Infers (Either String)

zonk :: Subst -> Type -> Type
zonk s t = case t of
  TMeta n | Just t' <- I.lookup n s -> zonk s t'
  TApp a b -> TApp (zonk s a) (zonk s b)
  _ -> t

unify :: Type -> Type -> Subst -> Maybe Subst
unify a b s = go (zonk s a) (zonk s b)
  where
    go (TMeta n) (TMeta m) | n == m = Just s
    go (TMeta n) t | n `notElem` metas t = Just (I.insert n t s)
    go t m@(TMeta _) = case t of { TMeta _ -> Nothing; _ -> go m t }
    go (TCon x) (TCon y) | x == y = Just s
    go (TVar x) (TVar y) | x == y = Just s
    go (TApp f x) (TApp g y) = unify f g s >>= unify x y
    go _ _ = Nothing

metas :: Type -> [Int]
metas t = case t of
  TMeta n  -> [n]
  TApp a b -> metas a ++ metas b
  _        -> []

mapTypes :: (a -> b) -> Term a -> Term b
mapTypes f t = case t of
  Var x     -> Var x
  Const c a -> Const c (f a)
  App g x   -> App (mapTypes f g) (mapTypes f x)
  RSec o e  -> RSec (mapTypes f o) (mapTypes f e)

zonkTerm :: Subst -> Term Type -> Term Type
zonkTerm = mapTypes . zonk

fresh :: Infer Type
fresh = state (\s -> (TMeta (iNext s), s { iNext = iNext s + 1 }))

-- | New unknowns for the variables of a type.
instantiate :: Type -> Infer Type
instantiate t = do
  m <- M.fromList <$> mapM (\v -> (,) v <$> fresh) (nub (tvars t))
  let go x = case x of
        TVar v   -> m M.! v
        TApp a b -> TApp (go a) (go b)
        _        -> x
  pure (go t)
  where tvars x = case x of { TVar v -> [v]; TApp a b -> tvars a ++ tvars b; _ -> [] }

unifyM :: (Type -> Type -> String) -> Type -> Type -> Infer ()
unifyM msg a b = do
  s <- gets iSubst
  case unify a b s of
    Just s' -> modify (\i -> i { iSubst = s' })
    Nothing -> lift (Left (msg (zonk s a) (zonk s b)))

lookupConst :: Sigs -> String -> Infer Type
lookupConst sigs c = case c of
  _ | Just t <- M.lookup c sigs -> instantiate t
  '"' : _  -> pure (listOf (TCon "Char"))
  '\'' : _ -> pure (TCon "Char")
  "[]" -> listOf <$> fresh
  ":"  -> do a <- fresh
             pure (a `fn` listOf a `fn` listOf a)
  "()" -> pure (TCon "()")
  '(' : ',' : _ -> do
    as <- mapM (const fresh) (drop 1 c)
    pure (foldr fn (foldl TApp (TCon c) as) as)
  _ | any isDigit c -> fresh      -- a number, of whatever type the context wants
  _ -> lift (Left ("`" ++ c ++ "` has no type signature"))

infer :: M.Map String Fixity -> Sigs -> Term () -> Infer (Term Type, Type)
infer fixes sigs = go
  where
    go t = case t of
      Var x -> do
        m <- gets (M.lookup x . iVars)
        ty <- maybe (do { a <- fresh; modify (\i -> i { iVars = M.insert x a (iVars i) }); pure a }) pure m
        pure (Var x, ty)
      Const c () -> do
        ty <- lookupConst sigs c
        pure (Const c ty, ty)
      App f x -> do
        (f', tf) <- go f
        (x', tx) <- go x
        r <- apply f tf x tx
        pure (App f' x', r)
      RSec o e -> do
        (o', to) <- go o
        (e', te) <- go e
        a <- fresh; b <- fresh; c <- fresh
        unifyM (\_ _ -> quote o ++ " is not a binary operator") to (a `fn` b `fn` c)
        unifyM (mismatch e) b te
        pure (RSec o' e', a `fn` c)
    apply f tf x tx = do
      a <- fresh; r <- fresh
      unifyM (\t _ -> quote f ++ " has the type `" ++ showType t ++ "` and takes no further argument") tf (a `fn` r)
      unifyM (mismatch x) a tx
      pure r
    mismatch x want have = quote x ++ " has the type `" ++ showType have ++ "`, but `" ++ showType want ++ "` is needed here"
    quote x = "`" ++ showTerm fixes x ++ "`"
