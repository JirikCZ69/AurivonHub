/** Krátkodobá připomínka „Vytisknout protokol" na dashboardu po dokončení zakázky (60 s). */
export function rememberRecentProtocol(id: number, title: string) {
  try {
    localStorage.setItem('recentProtocol', JSON.stringify({ id, title, time: Date.now() }));
  } catch {
    /* privátní režim Safari apod. — připomínka se jen nezobrazí */
  }
}
