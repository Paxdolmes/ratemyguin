// The weekly digest is for the iPhone and Android apps; the website build has none.

export function showNotificationsInApp() {}

export async function digestIsOn(): Promise<boolean> {
  return false;
}

export async function turnOnDigest(_city: string): Promise<string | null> {
  return 'The weekly digest is for the iPhone and Android apps.';
}

export async function turnOffDigest() {}
