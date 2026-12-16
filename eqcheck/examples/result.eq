  fmap id (Failure s)   -- Def. fmap
= Failure s             -- Def. id
= id (Failure s)

  fmap id (Success x)   -- Def. fmap
= Success (id x)        -- Def. id
= Success x             -- Def. id
= id (Success x)

  (fmap f . fmap g) (Failure s)   -- (.)
= fmap f (fmap g (Failure s))     -- fmap
= fmap f (Failure s)              -- fmap
= Failure s                       -- fmap
= fmap (f . g) (Failure s)

  (fmap f . fmap g) (Success x)   -- (.)
= fmap f (fmap g (Success x))     -- fmap
= fmap f (Success (g x))          -- fmap
= Success (f (g x))               -- (.)
= Success ((f . g) x)             -- fmap
= fmap (f . g) (Success x)

  pure id <*> Failure s     -- pure
= Success id <*> Failure s  -- (<*>)
= Failure s

  pure id <*> Success x     -- pure
= Success id <*> Success x  -- (<*>)
= Success (id x)            -- id
= Success x

  pure f <*> pure x        -- pure
= Success f <*> pure x     -- pure
= Success f <*> Success x  -- (<*>)
= Success (f x)            -- pure
= pure (f x)
