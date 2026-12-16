/** Read the same CSS palette used by the Sinapse components. */
export function obterAparenciaGerador() {
  const raiz = document.documentElement;
  const estilos = getComputedStyle(raiz);
  const cores = {};
  const nomes = ['slate', 'omega', 'red', 'emerald', 'amber', 'sky'];
  const variaveis = ['--c-surface'];
  for (const nome of nomes) {
    for (let tom = 50; tom <= 900; tom += tom === 50 ? 50 : 100) variaveis.push(`--c-${nome}-${tom}`);
  }
  for (const tom of [500, 600, 700]) variaveis.push(`--b-omega-${tom}`);
  for (const nome of variaveis) {
    const valor = estilos.getPropertyValue(nome).trim();
    if (valor) cores[nome] = valor;
  }
  return {
    escuro: raiz.classList.contains('dark'),
    fonte: getComputedStyle(document.body).fontFamily,
    cores,
  };
}
