// Runtime configuration for Français · Socratic Tutor v2.
// Public anon key is safe in client code because RLS restricts every table to auth.uid().
export const CONFIG = {
  SUPABASE_URL: 'https://fhwyuvnhdnaziccplpfe.supabase.co',
  SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZod3l1dm5oZG5hemljY3BscGZlIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc3OTg3NDQsImV4cCI6MjExMzM3NDc0NH0.xsOSw7aYhMNtsIuRlpII2e0PV3sMvcoW90VsfdO32Gs',
  DEFAULT_DAILY_NEW_LIMIT: 8,
  DEFAULT_DAILY_REVIEW_LIMIT: 120,
  TARGET_RETENTION: 0.9,
  LEARNER_NAME: 'Denis',
};

export function isSupabaseConfigured() {
  return Boolean(CONFIG.SUPABASE_URL && CONFIG.SUPABASE_ANON_KEY);
}
