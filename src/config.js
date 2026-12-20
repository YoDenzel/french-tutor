// Runtime configuration for Français · Socratic Tutor v2.
// Fill SUPABASE_URL and SUPABASE_ANON_KEY once the Supabase project is created.
// Anon key is safe in client code because RLS restricts every table to auth.uid().
export const CONFIG = {
  SUPABASE_URL: '',
  SUPABASE_ANON_KEY: '',
  DEFAULT_DAILY_NEW_LIMIT: 8,
  DEFAULT_DAILY_REVIEW_LIMIT: 120,
  TARGET_RETENTION: 0.9,
  LEARNER_NAME: 'Denis',
};

export function isSupabaseConfigured() {
  return Boolean(CONFIG.SUPABASE_URL && CONFIG.SUPABASE_ANON_KEY);
}
