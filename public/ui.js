let shellController = null;

function getFocusableElements(container) {
  return Array.from(container.querySelectorAll(
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
  )).filter((element) => !element.hidden && element.offsetParent !== null);
}

export function closeAppShell(options = {}) {
  if (shellController) shellController.close(options);
}

export function initAppShell() {
  if (shellController) return shellController;

  const sidebar = document.getElementById('app-sidebar');
  const toggle = document.getElementById('nav-toggle');
  const backdrop = document.getElementById('nav-backdrop');
  if (!sidebar || !toggle) return null;

  const mediaQuery = typeof window.matchMedia === 'function'
    ? window.matchMedia('(min-width: 1024px)')
    : { matches: true, addEventListener: null, removeEventListener: null };

  let open = false;

  function setAccessibility(isDesktop) {
    if (isDesktop) {
      sidebar.removeAttribute('inert');
      sidebar.removeAttribute('aria-hidden');
      return;
    }
    if (open) {
      sidebar.removeAttribute('inert');
      sidebar.removeAttribute('aria-hidden');
    } else {
      sidebar.setAttribute('inert', '');
      sidebar.setAttribute('aria-hidden', 'true');
    }
  }

  function close(options = {}) {
    const wasOpen = open;
    open = false;
    document.body.classList.remove('nav-open');
    sidebar.classList.remove('is-open');
    toggle.setAttribute('aria-expanded', 'false');
    if (backdrop) backdrop.hidden = true;
    setAccessibility(mediaQuery.matches);
    if (wasOpen && options.returnFocus) toggle.focus();
  }

  function show() {
    if (mediaQuery.matches) return;
    open = true;
    document.body.classList.add('nav-open');
    sidebar.classList.add('is-open');
    toggle.setAttribute('aria-expanded', 'true');
    if (backdrop) backdrop.hidden = false;
    setAccessibility(false);
    const closeButton = sidebar.querySelector('[data-nav-close]');
    if (closeButton) window.setTimeout(() => closeButton.focus(), 0);
  }

  toggle.addEventListener('click', () => {
    if (open) close({ returnFocus: true });
    else show();
  });

  document.querySelectorAll('[data-nav-close]').forEach((control) => {
    control.addEventListener('click', () => close({ returnFocus: true }));
  });

  sidebar.querySelectorAll('a[href]').forEach((link) => {
    link.addEventListener('click', () => close());
  });

  document.addEventListener('keydown', (event) => {
    if (!open) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      close({ returnFocus: true });
      return;
    }
    if (event.key !== 'Tab') return;
    const focusable = getFocusableElements(sidebar);
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });

  function syncMode() {
    close();
    setAccessibility(mediaQuery.matches);
  }

  if (mediaQuery.addEventListener) mediaQuery.addEventListener('change', syncMode);
  if (mediaQuery.addListener) mediaQuery.addListener(syncMode);
  syncMode();

  shellController = { close, show, isOpen: () => open };
  return shellController;
}

export function initDisclosurePanels() {
  document.querySelectorAll('[data-panel-toggle]').forEach((button) => {
    if (button.dataset.panelBound === 'true') return;
    const panel = document.getElementById(button.dataset.panelToggle || '');
    if (!panel) return;
    button.dataset.panelBound = 'true';

    function setOpen(shouldOpen, shouldFocus) {
      panel.hidden = !shouldOpen;
      button.setAttribute('aria-expanded', String(shouldOpen));
      if (!shouldFocus) return;
      if (shouldOpen) {
        const target = panel.querySelector('[data-panel-focus]')
          || panel.querySelector('input:not([type="file"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])');
        if (target) target.focus();
      } else {
        button.focus();
      }
    }

    button.addEventListener('click', () => setOpen(panel.hidden, true));
    panel.querySelectorAll('[data-panel-close]').forEach((control) => {
      control.addEventListener('click', () => setOpen(false, true));
    });
    panel.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false, true);
      }
    });
  });
}
