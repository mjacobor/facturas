// Se completa al publicar. Nada de esto es secreto: la clave privada de los avisos vive en el Llavero de la Mac.
const local = location.hostname === 'localhost';
export const API = local ? '/api' : 'https://script.google.com/macros/s/AKfycbz2uMLCNWpK38LRcLlW4Rq3dlOaxZy86CCdBySLJpaC7JPHyK2leiuVdBrFK7asQF6N9A/exec';
export const VAPID_PUBLICA = 'BCdUDelGxn4jO3Ej8S6GW9LeZiMOJYAKwJC66Xr8e-miemgkp6Z6zYPRN9Sk6Xm-sYDnoDQ_hvA6VXXUGmg8D_Q';
