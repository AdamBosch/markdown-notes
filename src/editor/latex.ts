import katex from 'katex';

const cache = new Map<string, { html: string } | { error: string }>();

/** Renders LaTeX to HTML. A mistake in it comes back as a message, never as an exception. */
export function renderLatex(source: string, display: boolean): { html: string } | { error: string } {
  const key = (display ? 'd' : 'i') + source;
  let result = cache.get(key);
  if (!result) {
    try {
      // `trust: false` keeps equations from adding links or outside images.
      result = { html: katex.renderToString(source, { displayMode: display, throwOnError: true, strict: 'ignore', trust: false }) };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // KaTeX ends with the place and a piece of the source, which is on screen already.
      result = { error: message.replace(/^KaTeX parse error:\s*/, '').replace(/ at (position \d+|end of input): [^]*$/, '') };
    }
    if (cache.size > 2000) cache.clear();
    cache.set(key, result);
  }
  return result;
}

export interface LatexCommand {
  label: string;
  /** What to insert, with ${} where the cursor stops. Same as the label when missing. */
  insert?: string;
  /** What the preview shows. Same as the label when missing. */
  preview?: string;
  detail?: string;
}

const symbols = `
alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa lambda mu nu xi pi varpi rho varrho
sigma varsigma tau upsilon phi varphi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega
infty partial nabla hbar ell Re Im aleph emptyset varnothing forall exists nexists neg top bot angle triangle
pm mp times div cdot ast star circ bullet oplus ominus otimes odot cap cup setminus land lor wedge vee
leq geq neq ll gg approx equiv sim simeq cong propto prec succ perp parallel mid nmid
in notin ni subset supset subseteq supseteq subsetneq sqsubseteq
to rightarrow leftarrow leftrightarrow Rightarrow Leftarrow Leftrightarrow implies iff mapsto uparrow downarrow
longrightarrow longleftarrow hookrightarrow rightharpoonup rightleftharpoons
ldots cdots vdots ddots quad qquad prime dagger
sum prod coprod int iint iiint oint bigcup bigcap bigoplus bigotimes
sin cos tan cot sec csc arcsin arccos arctan sinh cosh tanh log ln exp lim limsup liminf max min sup inf arg det dim ker gcd Pr
langle rangle lfloor rfloor lceil rceil lVert rVert lvert rvert
therefore because square blacksquare checkmark models vdash dashv
`
  .trim()
  .split(/\s+/)
  .map((name): LatexCommand => ({ label: `\\${name}` }));

const one = (name: string, sample: string, detail?: string): LatexCommand => ({
  label: `\\${name}`,
  insert: `\\${name}{\${}}`,
  preview: `\\${name}{${sample}}`,
  detail,
});

const templates: LatexCommand[] = [
  { label: '\\frac', insert: '\\frac{${}}{${}}', preview: '\\frac{a}{b}', detail: 'fraction' },
  { label: '\\dfrac', insert: '\\dfrac{${}}{${}}', preview: '\\dfrac{a}{b}', detail: 'large fraction' },
  { label: '\\tfrac', insert: '\\tfrac{${}}{${}}', preview: '\\tfrac{a}{b}', detail: 'small fraction' },
  { label: '\\binom', insert: '\\binom{${}}{${}}', preview: '\\binom{n}{k}', detail: 'binomial' },
  { label: '\\sqrt', insert: '\\sqrt{${}}', preview: '\\sqrt{x}', detail: 'square root' },
  { label: '\\sqrt[n]', insert: '\\sqrt[${n}]{${}}', preview: '\\sqrt[n]{x}', detail: 'nth root' },
  { label: '\\sum_{}^{}', insert: '\\sum_{${i=1}}^{${n}} ${}', preview: '\\sum_{i=1}^{n}', detail: 'sum with limits' },
  { label: '\\prod_{}^{}', insert: '\\prod_{${i=1}}^{${n}} ${}', preview: '\\prod_{i=1}^{n}', detail: 'product with limits' },
  { label: '\\int_{}^{}', insert: '\\int_{${a}}^{${b}} ${} \\, d${x}', preview: '\\int_a^b', detail: 'integral with limits' },
  { label: '\\lim_{}', insert: '\\lim_{${x} \\to ${0}} ${}', preview: '\\lim_{x \\to 0}', detail: 'limit' },
  { label: '\\left( \\right)', insert: '\\left( ${} \\right)', preview: '\\left( x \\right)', detail: 'growing brackets' },
  { label: '\\left[ \\right]', insert: '\\left[ ${} \\right]', preview: '\\left[ x \\right]', detail: 'growing brackets' },
  { label: '\\left\\{ \\right\\}', insert: '\\left\\\\{ ${} \\right\\\\}', preview: '\\left\\{ x \\right\\}', detail: 'growing brackets' },
  { label: '\\overset', insert: '\\overset{${}}{${}}', preview: '\\overset{a}{b}' },
  { label: '\\underset', insert: '\\underset{${}}{${}}', preview: '\\underset{a}{b}' },
  one('vec', 'v', 'vector'),
  one('hat', 'x'),
  one('widehat', 'xy'),
  one('bar', 'x'),
  one('overline', 'xy'),
  one('underline', 'xy'),
  one('tilde', 'x'),
  one('dot', 'x', 'time derivative'),
  one('ddot', 'x'),
  one('overbrace', 'xy'),
  one('underbrace', 'xy'),
  one('mathbb', 'R', 'number sets'),
  one('mathbf', 'v', 'bold'),
  one('boldsymbol', '\\beta', 'bold symbol'),
  one('mathcal', 'L', 'script'),
  one('mathfrak', 'g'),
  one('mathrm', 'd', 'upright'),
  one('text', 'text', 'words'),
  one('operatorname', 'rank', 'function name'),
  one('boxed', 'x', 'box'),
];

const matrix = (name: string, detail: string): LatexCommand => ({
  label: `\\begin{${name}}`,
  insert: `\\begin{${name}}\n\${a} & \${b} \\\\\n\${c} & \${d}\n\\end{${name}}`,
  preview: `\\begin{${name}}a&b\\\\c&d\\end{${name}}`,
  detail,
});

const environments: LatexCommand[] = [
  matrix('pmatrix', 'matrix ( )'),
  matrix('bmatrix', 'matrix [ ]'),
  matrix('vmatrix', 'determinant'),
  matrix('matrix', 'plain matrix'),
  {
    label: '\\begin{cases}',
    insert: '\\begin{cases}\n${x} & \\text{if } ${} \\\\\n${y} & \\text{otherwise}\n\\end{cases}',
    preview: '\\begin{cases}x\\\\y\\end{cases}',
    detail: 'cases',
  },
  {
    label: '\\begin{aligned}',
    insert: '\\begin{aligned}\n${a} &= ${b} \\\\\n&= ${c}\n\\end{aligned}',
    preview: '\\begin{aligned}a&=b\\\\&=c\\end{aligned}',
    detail: 'lined-up steps',
  },
];

export const latexCommands: LatexCommand[] = [...templates, ...environments, ...symbols];
