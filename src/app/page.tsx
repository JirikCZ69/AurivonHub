import { redirect } from 'next/navigation';

// Kořen aplikace: přihlášeného pustí rovnou na přehled, nepřihlášeného přesměruje proxy na /login.
export default function RootPage() {
  redirect('/dashboard');
}
