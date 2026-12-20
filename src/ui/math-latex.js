// EnerLab Industrial — conversor ligero LaTeX → MathML Core nativo (sin dependencias externas ni CDN).
// Permite presentar ecuaciones de ingeniería con notación matemática profesional en navegadores modernos.

const GREEK = {
  '\\alpha': 'α', '\\beta': 'β', '\\gamma': 'γ', '\\delta': 'δ', '\\Delta': 'Δ',
  '\\eta': 'η', '\\theta': 'θ', '\\varphi': 'φ', '\\phi': 'φ', '\\omega': 'ω',
  '\\Omega': 'Ω', '\\Sigma': 'Σ', '\\pi': 'π', '\\mu': 'μ', '\\tau': 'τ',
};

const SYMBOLS = {
  '\\cdot': '·', '\\times': '×', '\\pm': '±', '\\le': '≤', '\\ge': '≥',
  '\\neq': '≠', '\\approx': '≈', '\\infty': '∞', '\\to': '→', '\\Rightarrow': '⇒',
  '\\in': '∈', '\\quad': '\u2001', '\\qquad': '\u2001\u2001', '\\,': '\u2009', '\\;': '\u2005',
};

const FUNCS = new Set(['\\tan', '\\arccos', '\\sin', '\\cos', '\\min', '\\max', '\\log']);

function escXml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function readGroup(src, i) {
  while (i < src.length && src[i] === ' ') i++;
  if (i >= src.length) return { content: '', next: i };
  if (src[i] === '{') {
    let depth = 1;
    let j = i + 1;
    while (j < src.length && depth > 0) {
      if (src[j] === '{') depth++;
      else if (src[j] === '}') depth--;
      j++;
    }
    return { content: src.slice(i + 1, j - 1), next: j };
  }
  if (src[i] === '\\') {
    let j = i + 1;
    while (j < src.length && /[a-zA-Z]/.test(src[j])) j++;
    return { content: src.slice(i, j), next: j };
  }
  return { content: src[i], next: i + 1 };
}

function parseNodes(src) {
  const nodes = [];
  let i = 0;

  while (i < src.length) {
    const ch = src[i];
    if (ch === ' ' || ch === '\n' || ch === '\t') {
      i++;
      continue;
    }

    let node = null;

    if (ch === '{') {
      const g = readGroup(src, i);
      node = `<mrow>${parseNodes(g.content)}</mrow>`;
      i = g.next;
    } else if (ch === '\\') {
      let j = i + 1;
      if (j < src.length && !/[a-zA-Z]/.test(src[j])) {
        j++;
      } else {
        while (j < src.length && /[a-zA-Z]/.test(src[j])) j++;
      }
      const cmd = src.slice(i, j);
      i = j;

      if (cmd === '\\frac') {
        const num = readGroup(src, i);
        const den = readGroup(src, num.next);
        i = den.next;
        node = `<mfrac><mrow>${parseNodes(num.content)}</mrow><mrow>${parseNodes(den.content)}</mrow></mfrac>`;
      } else if (cmd === '\\sqrt') {
        const arg = readGroup(src, i);
        i = arg.next;
        node = `<msqrt><mrow>${parseNodes(arg.content)}</mrow></msqrt>`;
      } else if (cmd === '\\text' || cmd === '\\mathrm') {
        const arg = readGroup(src, i);
        i = arg.next;
        node = `<mtext>${escXml(arg.content)}</mtext>`;
      } else if (cmd === '\\bar') {
        const arg = readGroup(src, i);
        i = arg.next;
        node = `<mover accent="true"><mrow>${parseNodes(arg.content)}</mrow><mo>¯</mo></mover>`;
      } else if (cmd === '\\sum') {
        node = '<mo movablelimits="true">∑</mo>';
      } else if (cmd === '\\left' || cmd === '\\right') {
        while (i < src.length && src[i] === ' ') i++;
        const delim = src[i] ?? '';
        i++;
        if (delim !== '.') node = `<mo stretchy="true">${escXml(delim)}</mo>`;
      } else if (cmd === '\\begin') {
        const env = readGroup(src, i);
        i = env.next;
        const endTok = `\\end{${env.content}}`;
        const endIdx = src.indexOf(endTok, i);
        const body = endIdx >= 0 ? src.slice(i, endIdx) : src.slice(i);
        i = endIdx >= 0 ? endIdx + endTok.length : src.length;
        const rows = body
          .split('\\\\')
          .map((r) => r.trim())
          .filter(Boolean)
          .map((r) => {
            const cols = r.split('&').map((c) => `<mtd>${parseNodes(c.trim())}</mtd>`).join('');
            return `<mtr>${cols}</mtr>`;
          })
          .join('');
        node = `<mrow><mo stretchy="true">{</mo><mtable columnalign="left left">${rows}</mtable></mrow>`;
      } else if (FUNCS.has(cmd)) {
        node = `<mi mathvariant="normal">${cmd.slice(1)}</mi>`;
      } else if (GREEK[cmd]) {
        node = `<mi>${GREEK[cmd]}</mi>`;
      } else if (SYMBOLS[cmd]) {
        node = `<mo>${SYMBOLS[cmd]}</mo>`;
      } else if (cmd === '\\%') {
        node = '<mo>%</mo>';
      } else if (cmd === '\\|') {
        node = '<mo>‖</mo>';
      } else {
        node = `<mtext>${escXml(cmd.slice(1))}</mtext>`;
      }
    } else if (/[0-9]/.test(ch)) {
      let j = i;
      while (j < src.length && /[0-9,.]/.test(src[j])) j++;
      node = `<mn>${escXml(src.slice(i, j))}</mn>`;
      i = j;
    } else if (/[a-zA-ZáéíóúÁÉÍÓÚñÑ]/.test(ch)) {
      node = `<mi>${escXml(ch)}</mi>`;
      i++;
    } else {
      const op = ch === '-' ? '−' : ch;
      node = `<mo>${escXml(op)}</mo>`;
      i++;
    }

    if (!node) continue;

    // Subíndices (_) y superíndices (^) encadenados
    let sub = null;
    let sup = null;
    while (i < src.length) {
      while (i < src.length && src[i] === ' ') i++;
      if (src[i] === '_' && sub === null) {
        const g = readGroup(src, i + 1);
        sub = `<mrow>${parseNodes(g.content)}</mrow>`;
        i = g.next;
      } else if (src[i] === '^' && sup === null) {
        const g = readGroup(src, i + 1);
        sup = `<mrow>${parseNodes(g.content)}</mrow>`;
        i = g.next;
      } else {
        break;
      }
    }

    if (sub && sup) {
      nodes.push(node.includes('movablelimits') ? `<munderover>${node}${sub}${sup}</munderover>` : `<msubsup>${node}${sub}${sup}</msubsup>`);
    } else if (sub) {
      nodes.push(node.includes('movablelimits') ? `<munder>${node}${sub}</munder>` : `<msub>${node}${sub}</msub>`);
    } else if (sup) {
      nodes.push(node.includes('movablelimits') ? `<mover>${node}${sup}</mover>` : `<msup>${node}${sup}</msup>`);
    } else {
      nodes.push(node);
    }
  }
  return nodes.join('');
}

/** Convierte una expresión LaTeX en MathML nativo estilizado (en línea o en bloque). */
export function renderLatex(tex, { display = true, ariaLabel = '' } = {}) {
  const inner = parseNodes(tex);
  const label = ariaLabel ? ` aria-label="${escXml(ariaLabel)}"` : '';
  const math = `<math display="${display ? 'block' : 'inline'}"${label}>${inner}</math>`;
  return display ? `<div class="eq-math">${math}</div>` : math;
}
