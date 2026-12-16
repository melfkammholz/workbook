  fmap id (ZipList xs)  -- Definition fmap
= ZipList (map id xs)   -- Identity law for lists
= ZipList (id xs)       -- Definition id
= ZipList xs            -- Definition id
= id (ZipList xs)

  (fmap f . fmap g) (ZipList xs)  -- Definition (.)
= fmap f (fmap g (ZipList xs))    -- Definition fmap
= fmap f (ZipList (map g xs))     -- Definition fmap
= ZipList (map f (map g xs))      -- Definition (.)
= ZipList ((map f . map g) xs)    -- Composition law for lists
= ZipList (map (f . g) xs)        -- Definition fmap
= fmap (f . g) (ZipList xs)

  pure id <*> ZipList xs                -- Definition pure
= ZipList (repeat id) <*> ZipList xs    -- Definition (<*>)
= ZipList (zipWith ($) (repeat id) xs)  -- Lemma 1
= ZipList (map id xs)                   -- Identity law for lists
= ZipList (id xs)                       -- Definition id
= ZipList xs

  pure (.) <*> ZipList fs <*> ZipList gs <*> ZipList xs                -- Definition pure
= ZipList (repeat (.)) <*> ZipList fs <*> ZipList gs <*> ZipList xs    -- Definition (<*>)
= ZipList (zipWith ($) (repeat (.)) fs) <*> ZipList gs <*> ZipList xs  -- Lemma 1
= ZipList (map (.) fs) <*> ZipList gs <*> ZipList xs                   -- Definition (<*>)
= ZipList (zipWith ($) (map (.) fs) gs) <*> ZipList xs                 -- Definition (<*>)
= ZipList (zipWith ($) (zipWith ($) (map (.) fs) gs) xs)               -- Lemma 2
= ZipList (zipWith ($) fs (zipWith ($) gs xs))                         -- Definition (<*>)
= ZipList fs <*> ZipList (zipWith ($) gs xs)                           -- Definition (<*>)
= ZipList fs <*> (ZipList gs <*> ZipList xs)

  pure f <*> pure x                            -- Definition pure
= ZipList (repeat f) <*> pure x                -- Definition pure
= ZipList (repeat f) <*> ZipList (repeat x)    -- Definition (<*>)
= ZipList (zipWith ($) (repeat f) (repeat x))  -- Lemma 1
= ZipList (map f (repeat x))                   -- Lemma 3
= ZipList (repeat (f x))                       -- Definition pure
= pure (f x)

  ZipList fs <*> pure y                    -- Definition pure
= ZipList fs <*> ZipList (repeat y)        -- Definition (<*>)
= ZipList (zipWith ($) fs (repeat y))      -- Lemma 4
= ZipList (map ($ y) fs)                   -- Lemma 1
= ZipList (zipWith ($) (repeat ($ y)) fs)  -- Definition (<*>)
= ZipList (repeat ($ y)) <*> ZipList fs    -- Definition pure
= pure ($ y) <*> ZipList fs
