import React, {useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import './style.css';
function App(){
  const [status,setStatus]=useState('Проверяю подключение…');
  useEffect(()=>{
    const controller=new AbortController();
    fetch('/api/health',{signal:controller.signal,cache:'no-store'})
      .then(r=>{if(!r.ok) throw Error('Health check failed'); return r.json()})
      .then(x=>setStatus(x.status==='ok' && x.database==='sqlite'?'API и база данных работают':'База данных недоступна'))
      .catch(e=>{if(e.name!=='AbortError') setStatus('API недоступно')});
    return ()=>controller.abort();
  },[]);
  return <main><small>ЛИЧНЫЕ ФИНАНСЫ</small><h1>Finance</h1><p>Стартовая версия приложения.</p><p role="status">{status}</p></main>;
}
createRoot(document.getElementById('root')).render(<App/>);
