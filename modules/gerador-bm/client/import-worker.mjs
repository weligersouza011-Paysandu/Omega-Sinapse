import {readWorkbook,importWorkbook} from './xlsx.mjs';
import {previewPreviousHistory} from './history-import.mjs';
self.onmessage=event=>{try{const {project,buffer,file,hash,operation}=event.data;const workbook=readWorkbook(buffer);if(operation==='history'){self.postMessage({preview:previewPreviousHistory(project,workbook,file,hash)});return;}const result=importWorkbook(project,workbook,file,hash);self.postMessage({project:result});}catch(error){self.postMessage({error:error.message||'Não foi possível importar o arquivo.'});}};
