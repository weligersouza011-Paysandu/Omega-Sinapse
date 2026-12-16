import {normalize} from './core.mjs';

const label=select=>[...select.options].find(o=>o.value===select.value&&o.value)?.textContent||'';
export function syncDemobilizationSearch(form){
  for(const box of form.querySelectorAll('[data-demob-combobox]')){
    const input=box.querySelector('[data-demob-search]');if(input&&input.ownerDocument.activeElement!==input)input.value=label(box.querySelector('[data-demob-item]'));
  }
}

export function bindDemobilizationSearch(form){
  for(const box of form.querySelectorAll('[data-demob-combobox]')){
    const select=box.querySelector('[data-demob-item]'),input=box.querySelector('[data-demob-search]'),enhanced=box.querySelector('[data-demob-enhanced]'),popup=box.querySelector('[data-demob-popup]'),list=box.querySelector('[data-demob-list]'),status=box.querySelector('[data-demob-results]'),toggle=box.querySelector('[data-demob-toggle]'),doc=box.ownerDocument;
    let buttons=[],active=-1;
    // Initialize both controls from the row's declared selection.
    select.value=select.querySelector('option[selected]')?.value||'';
    select.hidden=true;select.setAttribute('aria-hidden','true');enhanced.hidden=false;input.value=label(select);
    function close(){popup.hidden=true;input.setAttribute('aria-expanded','false');input.removeAttribute('aria-activedescendant');input.value=label(select);active=-1;}
    function highlight(index){
      active=index;for(const [i,button] of buttons.entries()){button.classList.toggle('is-active',i===active);button.setAttribute('aria-selected',String(i===active));}
      if(active>=0){input.setAttribute('aria-activedescendant',buttons[active].id);buttons[active].scrollIntoView?.({block:'nearest'});}else input.removeAttribute('aria-activedescendant');
    }
    function choose(value){
      const option=[...select.options].find(o=>o.value===value);if(!option||option.disabled)return;
      select.value=value;close();select.dispatchEvent(new doc.defaultView.Event('change',{bubbles:true}));
      // Selection may rebuild the form and focus the next empty search field.
      if(input.isConnected){input.focus();close();}
    }
    function show(query='',typing=false){
      const terms=normalize(query).split(/\s+/).filter(Boolean),matches=[...select.options].filter(o=>o.value&&terms.every(term=>normalize(o.textContent).includes(term)));
      list.replaceChildren();buttons=[];active=-1;
      for(const [index,option] of matches.entries()){
        const button=doc.createElement('button');button.type='button';button.tabIndex=-1;button.id=list.id+'-'+index;button.dataset.demobChoice=option.value;button.setAttribute('role','option');button.setAttribute('aria-selected','false');button.disabled=option.disabled;button.textContent=option.textContent;
        if(option.disabled){button.setAttribute('aria-disabled','true');const note=doc.createElement('small');note.textContent='Já adicionado à lista';button.append(note);}
        button.addEventListener('mousedown',e=>e.preventDefault());button.addEventListener('click',()=>choose(option.value));list.append(button);buttons.push(button);
      }
      status.textContent=matches.length?matches.length+' desmobilizações encontradas':'Nenhuma desmobilização encontrada.';
      popup.hidden=false;input.setAttribute('aria-expanded','true');
      const selected=typing?buttons.findIndex(b=>!b.disabled):buttons.findIndex(b=>b.dataset.demobChoice===select.value&&!b.disabled);highlight(selected);
    }
    input.addEventListener('focus',()=>{show();input.select();});
    input.addEventListener('input',()=>show(input.value,true));
    input.addEventListener('keydown',e=>{
      if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();return;}
      if(e.key==='Tab'){close();return;}
      if(e.key==='Enter'&&!popup.hidden){e.preventDefault();const index=active>=0?active:buttons.findIndex(b=>!b.disabled);if(index>=0)choose(buttons[index].dataset.demobChoice);return;}
      if(!['ArrowDown','ArrowUp'].includes(e.key))return;e.preventDefault();if(popup.hidden)show();
      const available=buttons.map((button,index)=>button.disabled?-1:index).filter(i=>i>=0);if(!available.length)return;const at=available.indexOf(active),next=at<0?(e.key==='ArrowDown'?0:available.length-1):(at+(e.key==='ArrowDown'?1:-1)+available.length)%available.length;highlight(available[next]);
    });
    input.addEventListener('blur',e=>{if(!box.contains(e.relatedTarget))close();});
    toggle.addEventListener('mousedown',e=>e.preventDefault());toggle.addEventListener('click',()=>{const open=popup.hidden;input.focus();if(open)show();else close();});
    select.addEventListener('change',close);
  }
}
