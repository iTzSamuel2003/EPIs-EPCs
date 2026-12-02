-- Add the warehouse operator role separately so later migrations can safely use it.
alter type public.app_role add value if not exists 'almoxarife';
