/**
 * Admin button + login dialog. Signing in unlocks the developer timeline tools.
 *
 * Note: this runs entirely in the browser, so it keeps the tools out of sight
 * for normal visitors but is not real security: anyone can read the bundle.
 */
const ADMIN_USER = 'kylef';
const ADMIN_PASS = '123';
const SESSION_KEY = 'santa-tracker:admin';

function readSession(): boolean {
  try {
    return sessionStorage.getItem(SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

function writeSession(on: boolean): void {
  try {
    if (on) sessionStorage.setItem(SESSION_KEY, '1');
    else sessionStorage.removeItem(SESSION_KEY);
  } catch {
    /* private mode: login just won't survive a refresh */
  }
}

/** Forget the admin session and reload without the tools. */
export function logoutAdmin(): void {
  writeSession(false);
  try {
    sessionStorage.removeItem('santa-tracker:visitor-view');
  } catch {
    /* private mode */
  }
  location.reload();
}

export function setupAdmin(parent: HTMLElement, onLogin: () => void): void {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'admin-btn';
  parent.appendChild(btn);

  const dialog = document.createElement('dialog');
  dialog.className = 'admin-dialog';
  dialog.innerHTML = `
    <form method="dialog" class="admin-form" novalidate>
      <div class="ribbon" aria-hidden="true"></div>
      <h2>Elf HQ login</h2>
      <p class="admin-hint">Elves only!</p>
      <label>Username<input name="user" autocomplete="username" autocapitalize="off" spellcheck="false" required /></label>
      <label>Password<input name="pass" type="password" autocomplete="current-password" required /></label>
      <p class="admin-error" role="alert"></p>
      <div class="admin-actions">
        <button type="button" class="admin-cancel">Cancel</button>
        <button type="submit" class="admin-submit">Log in</button>
      </div>
    </form>`;
  parent.appendChild(dialog);
  const form = dialog.querySelector('form')!;
  const user = form.elements.namedItem('user') as HTMLInputElement;
  const pass = form.elements.namedItem('pass') as HTMLInputElement;
  const error = dialog.querySelector<HTMLElement>('.admin-error')!;

  let loggedIn = readSession();
  const render = () => {
    if (loggedIn) {
      btn.classList.remove('is-login');
      btn.innerHTML = '🔓 Log out';
      btn.title = 'Log out of admin';
    } else {
      btn.classList.add('is-login');
      btn.innerHTML = `<span class="admin-btn-title">🔒 Admin</span><span class="admin-btn-sub">Elves only!</span>`;
      btn.title = 'Admin login · elves only';
    }
  };
  render();

  btn.addEventListener('click', () => {
    if (loggedIn) return logoutAdmin();
    form.reset();
    error.textContent = '';
    dialog.showModal();
    user.focus();
  });
  dialog.querySelector('.admin-cancel')!.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close(); // click on the backdrop
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (user.value.trim() === ADMIN_USER && pass.value === ADMIN_PASS) {
      loggedIn = true;
      writeSession(true);
      render();
      dialog.close();
      onLogin();
    } else {
      error.textContent = 'Wrong username or password.';
      pass.value = '';
      pass.focus();
    }
  });

  if (loggedIn) onLogin();
}
