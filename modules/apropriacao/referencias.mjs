import {normalize as norm} from '../gerador-bm/client/measurement-common.mjs';
export const normalizarTag=value=>{const match=norm(value).match(/\b(?:JI|CAC|MEG|OH|RAN)\s*-?\s*\d+\b/g);return match?match.at(-1).replace(/\s/g,'').replace(/(?<=[A-Z])(?=\d)/,'-'):norm(value);};
export const extrairSs=(label,raw='')=>{const s=norm(label);return /\b998\b/.test(s)&&s.includes('MATURIDADE')?'998-MATURIDADE':s.match(/\bSS\s*\d+\/\d+\b/)?.[0].replace(/\s/g,'')||(/^998\b/.test(s)?'998':norm(raw));};
