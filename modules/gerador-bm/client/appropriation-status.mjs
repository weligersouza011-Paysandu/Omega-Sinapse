// Only inspect the row's status/destination, never the QQP description.
// Contractual maintenance/demobilization items remain normal quantity entries.
const statusWords=value=>String(value??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().split(/[^A-Z0-9]+/);
export function isDemobilizationStatus(value){
  const words=statusWords(value);
  return words.some(word=>/^(?:DESMOB|DEMOB)(?:$|IL|IZ)/.test(word)||word==='DESM');
}
export const isMaintenanceStatus=value=>statusWords(value).some(word=>/^MANUT(?:EN(?:CAO|COES)?)?$/.test(word));
export const isExcludedAppropriationStatus=value=>isDemobilizationStatus(value)||isMaintenanceStatus(value);
export const isExcludedAppropriationRecord=record=>isExcludedAppropriationStatus(record.sourceSs)||isExcludedAppropriationStatus(record.ssId);
