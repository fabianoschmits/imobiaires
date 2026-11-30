BEGIN;
-- The service worker updates geocoded coordinates directly. The correction
-- preservation trigger calls this predicate under the caller's role.
-- This grants predicate execution only; it does not make the worker an admin
-- or bypass the preservation of fields reviewed by an administrator.
GRANT EXECUTE ON FUNCTION public.is_admin() TO service_role;
COMMIT;
