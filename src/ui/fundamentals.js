// EnerLab Industrial — vista educativa de Fundamentos con notación matemática LaTeX → MathML nativo (A.4, A.7).

import { renderLatex } from './math-latex.js';

export function renderFundamentalsView() {
  return `
    <div class="view-header">
      <div>
        <h1>Fundamentos matemáticos y criterios de modelado</h1>
        <p>Ecuaciones del motor puro (v1.0.0) común a las cinco plantas industriales, supuestos didácticos, referencias verificadas y alcance de mejoras futuras.</p>
      </div>
    </div>

    <div class="notice notice-info mb-2">
      <span><strong>Aviso académico:</strong> los parámetros eléctricos, perfiles horarios, límites de protección y tarifas son <strong>ficticios y didácticos</strong>. Este simulador no es un instrumento certificado ni sustituye estudios de ingeniería reales.</span>
    </div>

    <div class="grid grid-2">
      <section class="card">
        <h2 class="card-title">1. Modelos de carga (ESP §4)</h2>
        <p class="text-sm">Motor energizado en régimen permanente con potencia mecánica nominal ${renderLatex('P_n', { display: false })}, rendimiento ${renderLatex('\\eta_n', { display: false })}, factor de potencia ${renderLatex('FP_n', { display: false })} y factor de carga ${renderLatex('x \\in [0, 1]', { display: false })}:</p>
        ${renderLatex('P_{\\text{in},n} = \\frac{P_n}{\\eta_n}, \\quad Q_n = P_{\\text{in},n} \\tan(\\arccos FP_n)')}
        ${renderLatex('P_0 = 0,50\\,(P_{\\text{in},n} - P_n), \\quad Q_0 = 0,55\\,Q_n')}
        ${renderLatex('P_{\\text{abs}}(x) = P_n x + P_0 + (P_{\\text{in},n} - P_n - P_0)\\,x^2')}
        ${renderLatex('Q(x) = Q_0 + (Q_n - Q_0)\\,x^2')}
        <p class="text-sm mt-2"><strong>Arranque simplificado (P-5):</strong> impedancia constante equivalente a ${renderLatex('k_I \\cdot I_n', { display: false })} y ${renderLatex('FP_{\\text{arr}}', { display: false })} que sustituye al régimen:</p>
        ${renderLatex('S_{\\text{arr}}(V_L) = S_{\\text{arr,nom}} \\left(\\frac{V_L}{V_{\\text{nom}}}\\right)^2')}
        <div class="table-wrap mt-2">
          <table class="data-table">
            <thead><tr><th>Método</th><th class="num">k_I [p.u.]</th><th class="num">FP arranque</th><th class="num">Duración [s]</th></tr></thead>
            <tbody>
              <tr><td>Arranque directo</td><td class="num">6,0</td><td class="num">0,30</td><td class="num">5</td></tr>
              <tr><td>Estrella-triángulo</td><td class="num">2,0</td><td class="num">0,35</td><td class="num">6</td></tr>
              <tr><td>Arrancador suave</td><td class="num">3,0</td><td class="num">0,40</td><td class="num">10</td></tr>
              <tr><td>Variador de frecuencia</td><td class="num">1,0</td><td class="num">0,90</td><td class="num">15</td></tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="card">
        <h2 class="card-title">2. Red radial equilibrada y transformador T1</h2>
        <p class="text-sm">Sistema trifásico equilibrado a <strong>60 Hz</strong> (común a todo nodo energizado), resuelto mediante barrido atrás-adelante fasorial referido al nivel secundario BT de cada planta (380 V, 440 V, 480 V o 690 V), tolerancia ${renderLatex('10^{-6}\\text{ pu}', { display: false })} y máximo 50 iteraciones:</p>
        ${renderLatex('S = \\sqrt{P^2 + Q^2}, \\quad I = \\frac{1000\\,S}{\\sqrt{3}\\,V_L}, \\quad FP = \\frac{P}{S}')}
        ${renderLatex('P_{\\text{pérd}} = \\frac{3\\,I^2 R}{1000}, \\quad Q_{\\text{pérd}} = \\frac{3\\,I^2 X}{1000}')}
        ${renderLatex('P_{\\text{red}} = \\sum P_{\\text{cargas}} + \\sum P_{\\text{pérd}}, \\quad Q_{\\text{red}} = \\sum Q_{\\text{cargas}} + \\sum Q_{\\text{pérd}} - Q_C')}
        ${renderLatex('\\text{Cargabilidad T1} = \\frac{I_{\\text{sec}}}{I_{n,\\text{sec}}} \\times 100\\%, \\quad I_{n,\\text{sec}} = 2430,95\\text{ A}')}
        <p class="text-xs muted mt-2">Referencia planta piloto láctea T1 (1 600 kVA, 22,9/0,38 kV): ${renderLatex('u_k = 6\\%,\\; r = 1\\%,\\; x = 5,92\\%,\\; P_0 = 2,50\\text{ kW}', { display: false })}. Las cinco plantas comparten este motor con sus propios inventarios y tensiones. Ante no convergencia, el resultado se marca incompleto, se pausa y no se integra energía (P-4).</p>
      </section>

      <section class="card">
        <h2 class="card-title">3. Compensación, energía, demanda y tarifa didáctica</h2>
        ${renderLatex('Q_C(V_L) = n \\cdot 50 \\left(\\frac{V_L}{380}\\right)^2 \\text{ [kvar]}')}
        ${renderLatex('E_P = \\sum P\\,\\Delta t_h, \\quad E_{Q,\\text{ind}} = \\sum \\max(0, Q)\\,\\Delta t_h, \\quad E_{Q,\\text{cap}} = \\sum \\max(0, -Q)\\,\\Delta t_h')}
        ${renderLatex('D_{15\\text{ min}} = \\frac{E_{\\text{ventana}}}{0,25\\text{ h}}, \\quad FC = \\frac{E_P}{D_{\\text{máx}} \\cdot H_{\\text{válidas}}}, \\quad \\text{IDE} = \\frac{E_P}{\\text{Prod. real}}')}
        ${renderLatex('C = E_{\\text{HP}}\\,t_{\\text{HP}} + E_{\\text{FP}}\\,t_{\\text{FP}} + D_{\\text{máx}}\\,t_D + \\max(0,\\; E_{Q,\\text{ind}} - \\alpha E_P)\\,t_Q')}
        <p class="text-xs muted mt-2">La comparación base vs. optimizada exige igualdad de planta, semilla, horizonte, producción solicitada y <strong>equivalencia de producción real (P-8, tolerancia ±0,5 %)</strong>.</p>
      </section>

      <section class="card">
        <h2 class="card-title">4. Cero vs. N/D, referencias E01/E02 y mejoras futuras</h2>
        <ul class="plant-specs mb-2">
          <li><strong>0</strong>: medición física igual a cero (demanda nula tras ventana completa de 15 min, equipo apagado).</li>
          <li><strong>Sin determinar (&lt; 15 min)</strong>: demanda máxima aún no disponible por no completarse una ventana alineada de 15 min (A.6).</li>
          <li><strong>N/D (sin tensión / indeterminado / no modelado / no aplica)</strong>: causas explícitas sin ceros ficticios (P-3).</li>
        </ul>
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>Caso ideal (380 V, sin pérdidas)</th><th class="num">P [kW]</th><th class="num">Q [kvar]</th><th class="num">S [kVA]</th><th class="num">FP</th><th class="num">Cargab.</th></tr></thead>
            <tbody>
              <tr><td><strong>E01</strong> (plena carga, 0 etapas)</td><td class="num">1 174,51</td><td class="num">691,16</td><td class="num">1 362,78</td><td class="num">0,86</td><td class="num">85,2 %</td></tr>
              <tr><td><strong>E02</strong> (E01 + 7 etapas = 350 kvar)</td><td class="num">1 174,51</td><td class="num">341,16</td><td class="num">1 223,05</td><td class="num">0,96</td><td class="num">76,4 %</td></tr>
            </tbody>
          </table>
        </div>
        <div class="notice mt-2 text-xs">
          <div>
            <strong>Mejoras futuras registradas (no implementadas aún, precisión A.7):</strong>
            modelamiento trifásico desequilibrado, THD de tensión, THD de corriente y revisión de niveles nominales de tensión y umbrales de alarma.
          </div>
        </div>
      </section>
    </div>
  `;
}
