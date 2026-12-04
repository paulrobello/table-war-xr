export const BOOTSTRAP_TITLE = 'Table War XR';

export function formatBootstrapStatus(isIwer: boolean): string {
  return isIwer ? `${BOOTSTRAP_TITLE} — IWER Emulation Ready` : `${BOOTSTRAP_TITLE} — Shell Ready`;
}

const root = typeof document !== 'undefined' ? document.getElementById('app') : null;
if (root) {
  const heading = document.createElement('h1');
  heading.textContent = BOOTSTRAP_TITLE;

  const status = document.createElement('p');
  status.textContent = formatBootstrapStatus(
    typeof __TABLE_WAR_IWER__ !== 'undefined' ? __TABLE_WAR_IWER__ : false,
  );

  root.replaceChildren(heading, status);
}
