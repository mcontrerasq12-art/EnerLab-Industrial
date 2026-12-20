// Mantener conectados los controles y sus antecesores mientras cambia la telemetría.
// Reinsertar incluso el mismo <select> cierra el desplegable nativo del navegador.
const fields = 'input, select, textarea';
const pending = new WeakMap();
const previous = new WeakMap();

function anchor(node) {
  if (node.nodeType !== 1) return null;
  const field = node.matches(fields) ? node : node.querySelector(fields);
  if (!field) return null;
  return [node.tagName,field.form?.id,field.form?.dataset.context,field.id,
    field.name,field.dataset.action,field.dataset.target].join('|');
}

function syncField(current, next) {
  // Una edición en curso puede abarcar muchos refrescos. Usar solo el último.
  if (current === document.activeElement) {
    if (!pending.has(current)) {
      current.addEventListener('blur', () => {
        const latest = pending.get(current);
        pending.delete(current);
        if (latest && current.isConnected) syncField(current, latest);
      }, {once:true});
    }
    pending.set(current,next);
    return;
  }
  if (current.type === 'range' && current.matches(':active')) return;
  if (current.tagName === 'SELECT') {
    // La selección local no cambia los atributos selected de la plantilla.
    if (!current.isEqualNode(next)) {
      const value = next.value;
      current.replaceChildren(...next.childNodes);
      current.value = value;
    }
  } else if (current.type !== 'file' && current.defaultValue !== next.defaultValue) {
    current.defaultValue = next.defaultValue;
    current.value = next.value;
  }
}

// Las ramas sin campos (mediciones, avisos, gráficas) se actualizan por separado.
// Un aviso nuevo puede desplazar un formulario sin cambiar su identidad.
function reconcile(parent, fresh) {
  const anchors = new Map();
  for (const node of parent.children) {
    const key = anchor(node);
    if (key) anchors.set(key,node);
  }
  let cursor = parent.firstChild;
  for (const next of [...fresh.childNodes]) {
    const key = anchor(next);
    const match = anchors.get(key);
    if (match && match.parentNode === parent) {
      while (cursor !== match) {
        const old = cursor;
        cursor = cursor.nextSibling;
        old.remove();
      }
      if (match.matches(fields)) syncField(match,next);
      else {
        for (const attr of [...match.attributes]) {
          if (!next.hasAttribute(attr.name)) match.removeAttribute(attr.name);
        }
        for (const {name,value} of next.attributes) {
          if (match.getAttribute(name)!==value) match.setAttribute(name,value);
        }
        reconcile(match,next);
      }
      cursor = match.nextSibling;
    } else if (!cursor || anchor(cursor) || key) {
      parent.insertBefore(next,cursor);
    } else {
      const old = cursor;
      cursor = cursor.nextSibling;
      if (!old.isEqualNode(next)) old.replaceWith(next);
    }
  }
  while (cursor) {
    const old = cursor;
    cursor = cursor.nextSibling;
    old.remove();
  }
}

export function updateView(root, html) {
  // Evitar reconstruir, por ejemplo, una tabla histórica idéntica cada segundo.
  const editable = root.querySelector(fields);
  if (editable && previous.get(root) === html) return;
  previous.set(root, html);
  if (!editable) {
    root.innerHTML = html;
    return;
  }
  const fresh = document.createElement('div');
  fresh.innerHTML = html;
  reconcile(root, fresh);
}
