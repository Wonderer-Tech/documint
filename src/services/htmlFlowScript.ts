import { resolveChangeImpact } from "./changeImpact";
// Runs inside the offline HTML report. No eval, worker or external assets.
export const flowScript = String.raw`
(() => {
  const root = document.getElementById('dm-flows');
  const {charts, impact, chunkSize} = JSON.parse(document.getElementById('df-data').textContent);
  const chunks = new Map();
  let strings;
  function decodeChart([nodes, edges]) {
    if (!strings) strings = JSON.parse(document.getElementById('df-strings').textContent);
    return {
      nodes: nodes.map(([label, path, line, kind, dataId, metadata]) => ({
        label: strings[label], path: strings[path], line, kind: strings[kind],
        ...(dataId ? { dataId } : {}), ...metadata
      })),
      edges: edges.map(([from, to, label, callSites, dataSite]) => ({
        from, to, label: strings[label],
        ...(callSites ? { callSites: callSites.map(([line, column]) => ({ line, column })) } : {}),
        ...(dataSite ? { dataSite: { path: strings[dataSite[0]], line: dataSite[1], column: dataSite[2] } } : {})
      }))
    };
  }
  function decodeLayout([positions, routes]) {
    const point = ([x, y]) => ({x, y});
    return {positions: positions.map(point), routes: routes.map(route => route.map(point))};
  }
  function loadPart(kind, index) {
    const id = 'df-' + kind + '-' + Math.floor(index / chunkSize);
    if (!chunks.has(id)) chunks.set(id, JSON.parse(document.getElementById(id).textContent));
    const chunk = chunks.get(id), offset = index % chunkSize;
    const entry = chunk[offset];
    if (Array.isArray(entry)) chunk[offset] = kind === 'chart' ? decodeChart(entry) : decodeLayout(entry);
    return chunk[offset];
  }
  const resolveImpact = (${resolveChangeImpact.toString()});
  const impactOptions = new Map(), journeyOptions = new Map();
  charts.forEach((c,i) => { if (c.journeyId) journeyOptions.set(c.journeyId,i); });
  for (const kind of ['file','function']) {
    for (const subject of (kind === 'file' ? impact?.files : impact?.functions) || []) {
      const title = (kind === 'file' ? 'File · ' : 'Function · ') + subject.label +
        (kind === 'function' ? ' · ' + subject.path + ':' + subject.line : '');
      impactOptions.set(JSON.stringify([kind,subject.id]),charts.length);
      charts.push({group:'Change impact',title,impactRoot:subject.id,impactKind:kind,
        firstLabel:subject.label, firstPath:subject.path, paths:[subject.path]});
    }
  }
  const get = key => root.querySelector('[data-df="' + key + '"]');
  const picker = get('picker'), canvas = get('canvas'), scene = get('scene');
  const search = root.querySelector('input');
  const headings = new Map(Array.from(document.querySelectorAll('main [data-documint-file-path][id]'),
    h => [h.dataset.documintFilePath, h.id]));
  const svg = (name, attrs, parent, label) => {
    const el = document.createElementNS('http://www.w3.org/2000/svg', name);
    for (const [key,value] of Object.entries(attrs)) el.setAttribute(key, value);
    if (label !== undefined) el.textContent = label;
    parent.appendChild(el);
    return el;
  };
  const dataGroup = group => group === 'Data flow' || group === 'Data flow details';
  const related = new Map(), callFocus = new Map(), dataPages = new Map(), functionCharts = new Map();
  const chartsByGroup = new Map();
  charts.forEach((chart, index) => {
    const indices = chartsByGroup.get(chart.group) || [];
    indices.push(index);
    chartsByGroup.set(chart.group, indices);
  });
  for (const group of ['Execution','Calls','Data flow','Data flow details','Feature journey','Business workflow','React hierarchy','Server actions','Form workflow','Structure','Imports','Symbols']) {
    for (const i of chartsByGroup.get(group) || []) {
      const chart = charts[i];
      if (group === 'Calls' && !callFocus.has(chart.firstCallId)) callFocus.set(chart.firstCallId, i);
      if (dataGroup(group)) for (const id of chart.dataIds || []) {
        if (!dataPages.has(id)) dataPages.set(id, []);
        dataPages.get(id).push(i);
      }
      if (chart.functionId) {
        if (!functionCharts.has(chart.functionId)) functionCharts.set(chart.functionId, new Map());
        const map = functionCharts.get(chart.functionId);
        if (!map.has(group)) map.set(group, i);
      }
      const paths = group === 'Calls' || dataGroup(group) || ['Feature journey','Business workflow','React hierarchy','Form workflow','Server actions','Security'].includes(group) ? chart.paths : [chart.firstPath];
      for (const path of paths) {
        if (!related.has(path)) related.set(path, []);
        related.get(path).push(i);
      }
    }
  }
  let chart, layout, current, history, nodes, lines, timer, drag, journeyReturn, impactResult, impactKind, impactPage = 0;
  let scale = 1, x = 0, y = 0;
  function position() {
    scene.setAttribute('transform', 'translate(' + x + ' ' + y + ') scale(' + scale + ')');
  }
  function fit() {
    const b = scene.getBBox();
    if (!b.width || !b.height || canvas.clientWidth <= 36 || canvas.clientHeight <= 90) return;
    scale = Math.min(1.25,(canvas.clientWidth-36)/b.width,(canvas.clientHeight-90)/b.height);
    x = canvas.clientWidth/2 - scale*(b.x+b.width/2);
    y = canvas.clientHeight/2 - scale*(b.y+b.height/2);
    position();
  }
  function zoom(by) {
    const next = Math.min(3,Math.max(.04,scale*by));
    x = canvas.clientWidth/2 + (x-canvas.clientWidth/2)*next/scale;
    y = canvas.clientHeight/2 + (y-canvas.clientHeight/2)*next/scale;
    scale = next;
    position();
  }
  get('fit').onclick = fit;
  get('in').onclick = () => zoom(1.3);
  get('out').onclick = () => zoom(1/1.3);
  canvas.onpointerdown = event => {
    if (event.target.closest('[role=button]')) return;
    canvas.setPointerCapture(event.pointerId);
    drag = [event.clientX-x,event.clientY-y];
  };
  canvas.onpointermove = event => {
    if (!drag) return;
    x = event.clientX-drag[0]; y = event.clientY-drag[1]; position();
  };
  canvas.onlostpointercapture = () => { drag = null; };
  new ResizeObserver(fit).observe(canvas);

  function pause() {
    clearTimeout(timer); timer = undefined;
    scene.classList.remove('playing');
    lines?.forEach(line => line.classList.remove('travel'));
    get('play').textContent = 'Play';
  }
  function directedWalk() { return ['React hierarchy','Server actions','Form workflow','Business workflow'].includes(chart.group) || chart.group === 'Execution' || chart.group === 'Feature journey' || chart.group === 'Change impact'; }
  function outgoing() {
    return chart.edges.filter(edge => edge.from === current);
  }
  function show(id, edge, center = true) {
    current = id;
    nodes.forEach((el,i) => {
      el.classList.toggle('current', i === id);
      el.setAttribute('aria-pressed', String(i === id));
    });
    lines.forEach((line,i) => line.classList.toggle('active', chart.edges[i] === edge));
    const node = chart.nodes[id], pos = layout.positions[id];
    if (center && (scale < .72 || x+pos.x*scale < 10 || y+pos.y*scale < 30 ||
        x+(pos.x+184)*scale > canvas.clientWidth-10 || y+(pos.y+72)*scale > canvas.clientHeight-45)) {
      scale = Math.max(.92,scale);
      x = canvas.clientWidth/2-(pos.x+92)*scale;
      y = canvas.clientHeight/2-(pos.y+36)*scale;
      position();
    }
    const path = node.path.replace(/\\/g,'/');
    get('detail').textContent = node.label;
    get('path').textContent = (chart.group === 'Architecture comparison' ? path : path + ':' + node.line) +
      (chart.group === 'Change impact' ? ' · distance ' + impactResult.distances[id] : '') +
      (chart.group === 'Feature journey' && node.journeyUnresolved ? ' · ' + node.journeyUnresolved + ' unresolved site(s)' : '');
    get('source').hidden = chart.group === 'Architecture comparison' || path.split('/').includes('..');
    get('source').href = '../' + path.split('/').map(encodeURIComponent).join('/') + '#L' + node.line;
    get('docs').hidden = chart.group === 'Architecture comparison' || !headings.has(path);
    get('docs').href = '#' + headings.get(path);
    const impactFunction = node.callId || chart.functionId;
    const impactTarget = impactOptions.get(JSON.stringify([impactFunction ? 'function' : 'file',impactFunction || path]));
    const currentChart = Number(picker.value);
    const tracePages = dataGroup(chart.group) ? dataPages.get(node.dataId) || [] : [];
    const nextTracePage = tracePages.length > 1 ? tracePages[(tracePages.indexOf(currentChart) + 1) % tracePages.length] : -1;
    const target = chart.group === 'Change impact' ? (impactTarget === Number(picker.value) ? -1 : impactTarget ?? -1) : chart.group === 'Calls' ? (callFocus.get(node.callId) ?? -1) :
      dataGroup(chart.group) ? nextTracePage :
      (related.get(path)?.find(i => charts[i] !== chart) ?? -1);
    get('open').textContent = chart.group === 'Change impact' ? 'Inspect impact' : chart.group === 'Calls' ? 'Explore calls' : dataGroup(chart.group) ? 'Explore data' : 'Open flow';
    get('open').hidden = chart.group === 'Architecture comparison' || target < 0 || charts[target] === chart || chart.group === 'Execution' || chart.group === 'Feature journey' || chart.group === 'Change impact';
    const openRelated = destination => {
      search.value = ''; populate(destination);
      if (dataGroup(chart.group) && node.dataId) {
        const index = chart.nodes.findIndex(n => n.dataId === node.dataId);
        if (index >= 0) show(index);
      }
    };
    get('open').onclick = () => openRelated(target);
    const choices = get('choices'), edges = outgoing();
    choices.replaceChildren();
    if (chart.group === 'Calls') {
      const incident = chart.edges.filter(e => e.from === id || e.to === id);
      for (const option of incident) {
        const outgoing = option.from === id;
        const peer = chart.nodes[outgoing ? option.to : option.from];
        const button = document.createElement('button');
        button.textContent = (outgoing ? 'Calls: ' : 'Called by: ') + peer.label;
        button.title = option.callSites.length + ' source call site(s)';
        button.onclick = () => { pause(); history.push({id:current,edge:option}); show(outgoing ? option.to : option.from,option); };
        choices.append(button);
        const caller = chart.nodes[option.from];
        for (const site of option.callSites.slice(0, 5)) {
          const link = document.createElement('a');
          link.textContent = 'L' + site.line + ':' + site.column;
          link.target = '_blank'; link.rel = 'noopener';
          link.title = caller.path + ':' + site.line + ':' + site.column;
          link.href = '../' + caller.path.split('/').map(encodeURIComponent).join('/') + '#L' + site.line;
          if (!caller.path.split('/').includes('..')) choices.append(link);
        }
        if (option.callSites.length > 5) choices.append('+' + (option.callSites.length - 5) + ' more call sites');
      }
    } else if (['Feature journey','Business workflow','React hierarchy','Server actions','Form workflow'].includes(chart.group)) {
      for (const option of edges) {
        const peer = chart.nodes[option.to];
        const button = document.createElement('button');
        button.textContent = 'Follow: ' + peer.label;
        button.title = option.label;
        button.onclick = () => {
          pause(); step(option);
          scene.style.setProperty('--df-time', '650ms');
          lines[chart.edges.indexOf(option)].classList.add('travel');
        };
        choices.append(button);
        for (const site of (option.callSites || []).slice(0, 5)) {
          if (node.path.split('/').includes('..')) continue;
          const link = document.createElement('a');
          link.textContent = 'L' + site.line + ':' + site.column;
          link.title = node.path + ':' + site.line + ':' + site.column;
          link.target = '_blank'; link.rel = 'noopener';
          link.href = '../' + node.path.split('/').map(encodeURIComponent).join('/') + '#L' + site.line;
          choices.append(link);
        }
        if (option.callSites?.length > 5) choices.append('+' + (option.callSites.length - 5) + ' more call sites');
      }
      for (const [group, label] of [['Execution','Execution flow'],['Data flow','Data flow'],['Calls','Call graph']]) {
        const index = functionCharts.get(node.callId)?.get(group);
        if (index === undefined) continue;
        const button = document.createElement('button');
        button.textContent = label;
        button.onclick = () => {
          journeyReturn = { index:Number(picker.value), node:current, history:history.slice() };
          search.value = ''; populate(index);
        };
        choices.append(button);
      }
      if (chart.journeyLimited) choices.append('Bounded preview · explore call graphs to continue.');
    } else if (chart.group === 'Change impact') {
      for (const option of edges) {
        const button = document.createElement('button');
        button.textContent = 'Propagate: ' + chart.nodes[option.to].label;
        button.onclick = () => {
          pause(); step(option);
          scene.style.setProperty('--df-time','650ms');
          lines[chart.edges.indexOf(option)].classList.add('travel');
        };
        choices.append(button);
        appendEvidence(choices,option.dataSite,option.label);
      }
    } else if (dataGroup(chart.group) || chart.group === 'Database ER' || (chart.group === 'Security' || chart.group === 'Coverage' || chart.group === 'Architecture comparison')) {
      for (const option of chart.edges.filter(e => e.from === id || e.to === id)) {
        const outgoing = option.from === id;
        const peer = chart.nodes[outgoing ? option.to : option.from];
        const button = document.createElement('button');
        button.textContent = (chart.group === 'Database ER' ? (outgoing ? 'References: ' : 'Referenced by: ') : chart.group === 'Architecture comparison' ? (outgoing ? 'Imports: ' : 'Imported by: ') : chart.group === 'Coverage' ? (outgoing ? 'Routine: ' : 'File: ') : (outgoing ? 'Flows to: ' : 'From: ')) + peer.label;
        button.title = option.label;
        button.onclick = () => {
          pause(); history.push({id:current,edge:option}); show(outgoing ? option.to : option.from,option);
          scene.style.setProperty('--df-time', '650ms');
          lines[chart.edges.indexOf(option)].classList.add('travel');
        };
        choices.append(button);
        const site = option.dataSite;
        if (site && !site.path.split('/').includes('..')) {
          const link = document.createElement('a');
          link.textContent = 'L' + site.line + ':' + site.column;
          link.title = site.path + ':' + site.line + ':' + site.column;
          link.target = '_blank'; link.rel = 'noopener';
          link.href = '../' + site.path.split('/').map(encodeURIComponent).join('/') + '#L' + site.line;
          choices.append(link);
        }
      }
    } else if (edges.length > 1 && chart.group !== "Structure" && chart.group !== "Cycles") {
      choices.append('Choose path');
      for (const option of edges) {
        const button = document.createElement('button');
        button.textContent = option.label || chart.nodes[option.to].label;
        button.title = chart.nodes[option.to].label;
        button.onclick = () => step(option);
        choices.append(button);
      }
    }
    if (dataGroup(chart.group)) {
      const detailGroup = chart.group === 'Data flow details' ? 'Data flow' : 'Data flow details';
      const destination = tracePages.find(i => charts[i].group === detailGroup) ??
        functionCharts.get(chart.functionId)?.get(detailGroup);
      if (destination !== undefined) {
        const button = document.createElement('button');
        button.textContent = detailGroup === 'Data flow details' ? 'Expression details' : 'Value overview';
        button.onclick = () => openRelated(destination);
        choices.append(button);
      }
    }
    if (tracePages.length > 2) {
      const select = document.createElement('select');
      select.setAttribute('aria-label', 'Value trace diagram');
      for (const page of tracePages) select.append(new Option(charts[page].title, String(page)));
      select.value = String(currentChart);
      select.onchange = () => openRelated(Number(select.value));
      choices.append(select);
    }
    if (chart.group !== 'Change impact' && impactTarget !== undefined) {
      const button = document.createElement('button');
      button.textContent = 'Change impact';
      button.onclick = () => { search.value = ''; populate(impactTarget); };
      choices.append(button);
    }
    if (journeyReturn && chart.group !== 'Feature journey') {
      const back = document.createElement('button');
      back.textContent = 'Return to journey';
      back.onclick = () => {
        const previous = journeyReturn; journeyReturn = undefined;
        search.value = ''; populate(previous.index); history = previous.history; show(previous.node, history.at(-1)?.edge);
      };
      choices.append(back);
    }
    get('prev').disabled = !history.length;
    get('next').disabled = chart.group === 'Calls' || dataGroup(chart.group) || chart.group === 'Database ER' || (chart.group === 'Security' || chart.group === 'Coverage' || chart.group === 'Architecture comparison') ? true : directedWalk() ? edges.length !== 1 : current === nodes.length - 1;
    get('play').disabled = chart.group === 'Calls' || dataGroup(chart.group) || chart.group === 'Database ER' || (chart.group === 'Security' || chart.group === 'Coverage' || chart.group === 'Architecture comparison') || nodes.length === 1 || (chart.group === 'Execution' && edges.length > 1) || (directedWalk() && chart.group !== 'Execution' && edges.length !== 1);
  }
  function step(edge) {
    const edges = outgoing();
    const target = edge || (directedWalk() ? edges[0] : edges.find(e => e.to === current+1));
    const next = target ? target.to : current+1;
    const loop = history.some(h => h.id === next) || next === current;
    history.push({id:current, edge:target});
    show(next,target);
    if (loop || get('next').disabled) pause();
  }
  function schedule() {
    clearTimeout(timer);
    const route = outgoing().find(e => directedWalk() || e.to === current+1);
    lines.forEach((line,i) => line.classList.toggle('travel',chart.edges[i] === route));
    scene.style.setProperty('--df-time', (1250 / Number(get('speed').value))+'ms');
    timer = setTimeout(() => {
      step();
      if (timer !== undefined) schedule();
    }, 1450 / Number(get('speed').value));
  }
  function reset() { pause(); history = []; fit(); show(0,null,false); }
  get('reset').onclick = reset;
  get('prev').onclick = () => { pause(); show(history.pop().id,history.at(-1)?.edge); };
  get('next').onclick = () => { pause(); step(); };
  get('speed').onchange = () => { if (timer !== undefined) schedule(); };
  get('play').onclick = () => {
    if (timer !== undefined) return pause();
    if (get('next').disabled) reset();
    if (get('next').disabled) return;
    show(current, history.at(-1)?.edge);
    scene.classList.add('playing');
    get('play').textContent = 'Pause';
    schedule();
  };
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
  function appendEvidence(container,site,label) {
    if (!site || site.path.split('/').includes('..')) return;
    const link = document.createElement('a');
    link.textContent = (label || 'Source') + ' · ' + site.path + ':' + site.line;
    link.href = '../' + site.path.split('/').map(encodeURIComponent).join('/') + '#L' + site.line;
    link.target = '_blank'; link.rel = 'noopener';
    container.append(link);
  }
  function renderImpactList() {
    if (!impactResult) return;
    const category = get('impact-category').value;
    const items = impactResult[category];
    const pages = Math.max(1,Math.ceil(items.length/20));
    impactPage = Math.min(impactPage,pages-1);
    get('impact-page').textContent = (impactPage+1) + ' / ' + pages + ' · ' + items.length + ' results';
    get('impact-prev').disabled = impactPage === 0;
    get('impact-next').disabled = impactPage+1 >= pages;
    const list = get('impact-list');
    list.replaceChildren();
    if (!items.length) list.textContent = 'No resolved impacts in this category.';
    for (const item of items.slice(impactPage*20,(impactPage+1)*20)) {
      const row = document.createElement('li');
      const label = document.createElement('strong');
      label.textContent = item.label + (item.distance === undefined ? '' : ' · distance ' + item.distance);
      row.append(label);
      appendEvidence(row,{path:item.path,line:item.line},'Definition');
      if (item.evidence) appendEvidence(row,item.evidence.site,item.evidence.label);
      const target = category === 'journeys' ? journeyOptions.get(item.id) :
        impactOptions.get(JSON.stringify([category === 'files' ? 'file' : 'function', item.id]));
      if (target !== undefined) {
        const button = document.createElement('button');
        button.textContent = category === 'journeys' ? 'Open journey' : 'Inspect impact';
        button.onclick = () => { search.value = ''; populate(target); };
        row.append(button);
      }
      list.append(row);
    }
  }
  get('impact-category').onchange = () => { impactPage = 0; renderImpactList(); };
  get('impact-prev').onclick = () => { impactPage--; renderImpactList(); };
  get('impact-next').onclick = () => { impactPage++; renderImpactList(); };
  function draw() {
    pause();
    chart = charts[Number(picker.value)];
    impactResult = chart.impactRoot !== undefined ? resolveImpact(impact,chart.impactKind,chart.impactRoot) : undefined;
    impactKind = chart.impactKind;
    get('impact-panel').hidden = !impactResult;
    if (impactResult) {
      chart = impactResult.chart;
      layout = impactResult.layout;
      const direct = items => items.filter(n => n.distance === 1).length;
      get('impact-summary').textContent = impactResult.files.length + ' affected files (' + direct(impactResult.files) +
        ' direct, ' + (impactResult.files.length-direct(impactResult.files)) + ' transitive) · ' + impactResult.callers.length + ' callers (' + direct(impactResult.callers) +
        ' direct, ' + (impactResult.callers.length-direct(impactResult.callers)) + ' transitive) · ' + impactResult.journeys.length + ' entry candidates' +
        (impactResult.hidden ? ' · ' + impactResult.hidden + ' outside graph preview' : '');
      impactPage = 0; get('impact-category').value = impactKind === 'file' ? 'files' : 'callers'; renderImpactList();
    } else {
      Object.assign(chart, loadPart('chart', Number(picker.value)));
      layout = loadPart('layout', chart.layout);
    }
    scene.replaceChildren();
    get('mode').textContent = chart.group === 'Change impact' ? 'Static impact / shortest-path preview · dependency → dependent' : chart.group === 'Execution' ? 'D2  /  Possible path · static analysis' :
      ['React hierarchy','Server actions','Form workflow','Business workflow'].includes(chart.group) ? 'D2 / '+chart.group+' · static evidence' :
      chart.group === 'Feature journey' ? 'D2  /  Possible feature reachability · not runtime order' :
      dataGroup(chart.group) ? 'D2  /  Possible value dependencies · not execution order' :
      chart.group === 'Architecture comparison' ? 'D2  /  '+(chart.comparisonSide === 'before' ? 'Baseline' : 'Target')+' snapshot · resolved module imports, not runtime order' :
      chart.group === 'Coverage' ? 'D2  /  Measured test sites · not execution order' :
      chart.group === 'Security' ? 'D2  /  Possible source-to-sink dependency · not runtime execution' :
      chart.group === 'Calls' ? 'D2  /  Static calls · resolved caller to callee, not execution order' :
      chart.group === 'Database ER' ? 'D2  /  Declared database relationships · referencing → referenced entity' :
      chart.group === 'Structure' ? 'D2  /  Structure · arrows show containment' :
      chart.group === 'Cycles' ? 'D2  /  Circular component · resolved imports, not runtime order' :
      chart.group === 'Symbols' ? 'D2  /  Symbol tour' : 'D2  /  Dependency tour · arrows show imports';
    lines = layout.routes.map((route,i) => {
      const curve = route.length > 3 && (route.length-1)%3 === 0;
      const d = route.map((p,j) => (!j ? 'M' : curve ? (j === 1 ? 'C' : '') : 'L') + p.x + ' ' + p.y).join(' ');
      svg('path',{d,class:'df-edge'},scene);
      const line = svg('path',{d,class:'df-trace',pathLength:1},scene);
      if (chart.edges[i].label) {
        const mid = line.getPointAtLength(line.getTotalLength()/2);
        svg('text',{x:mid.x,y:mid.y-5,class:'df-label'},scene,chart.edges[i].label);
      }
      return line;
    });
    nodes = chart.nodes.map((node,i) => {
      const {x,y} = layout.positions[i];
      const el = svg('g',{transform:'translate('+x+' '+y+')',class:node.kind,role:'button',
        tabindex:0,'aria-label':node.label},scene);
      svg('title',{},el,node.label+' · '+node.path+':'+node.line);
      svg('rect',{width:184,height:72,rx:14},el);
      const tag = chart.group === 'Change impact' ? (i === 0 ? 'Changed root' : 'Distance ' + impactResult.distances[i]) : chart.group === 'Execution' ? node.kind : chart.group === 'Architecture' ? 'Module' :
        chart.group === 'Feature journey' ? (node.callId ? 'Function' : 'Entry') : chart.group === 'Calls' ? 'Function' : dataGroup(chart.group) ? node.dataKind : chart.group === 'Database ER' ? 'Entity' : chart.group === 'Structure' ? 'Element' : chart.group === 'Symbols' ? 'Symbol' : 'File';
      svg('text',{x:92,y:19,class:'df-tag'},el,tag.toUpperCase()+'  /  '+(i+1));
      const label = node.label.length > 38 ? node.label.slice(0,36)+'…' : node.label;
      const rows = label.length > 19 ? [label.slice(0,19),label.slice(19)] : [label];
      rows.forEach((row,k) => {
        const text = svg('text',{x:92,y:(rows.length===1?47:40)+k*18},el,row);
        if (text.getComputedTextLength()>164) {
          text.setAttribute('textLength','164'); text.setAttribute('lengthAdjust','spacingAndGlyphs');
        }
      });
      el.onclick = () => { pause(); history = []; show(i); };
      el.onkeydown = event => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); el.onclick(); }
      };
      return el;
    });
    reset();
  }
  const category=get('category');
  for (const group of new Set(charts.map(c=>c.group))) category.append(new Option(group,group));
  category.onchange=()=>{journeyReturn=undefined;populate(-1);};
  let diagramPage=0, searchIndex;
  function populate(index,requested=0) {
    const term = search.value.toLowerCase().trim();
    const groups = new Map();
    picker.replaceChildren();
    if(index>=0 && category.value!==charts[index]?.group)category.value=charts[index]?.group==='Data flow details'?'Data flow details':'';
    if (term && !searchIndex) searchIndex = JSON.parse(document.getElementById('df-search').textContent);
    const matches=[];
    charts.forEach((c,i) => {
      if (category.value && c.group!==category.value)return;
      if (!category.value && c.group==='Data flow details' && charts[index]?.group!=='Data flow details') return;
      if (term && !(c.group+' '+c.title).toLowerCase().includes(term) &&
          !(c.impactRoot !== undefined ? c.paths.some(path => path.toLowerCase().includes(term)) :
            searchIndex.rows[i].some(id => searchIndex.terms[id].includes(term)))) return;
      matches.push(i);
    });
    if(term){
      const rank=i=>charts[i].group==="Execution" && charts[i].firstLabel?.toLowerCase()===term?0:
        charts[i].title.toLowerCase().startsWith(term)?1:2;
      matches.sort((a,b)=>rank(a)-rank(b));
    }
    const size=100, pages=Math.ceil(matches.length/size);
    diagramPage=Math.max(0,Math.min(pages-1,index>=0?Math.floor(matches.indexOf(index)/size):requested));
    get('page').textContent=pages?(diagramPage+1)+' / '+pages+' · '+matches.length+' diagrams':'0 diagrams';
    get('page-prev').disabled=diagramPage===0;
    get('page-next').disabled=diagramPage+1>=pages;
    matches.slice(diagramPage*size,(diagramPage+1)*size).forEach(i=>{
      const c=charts[i];
      if (!groups.has(c.group)) {
        const group = document.createElement('optgroup');
        group.label = c.group; groups.set(c.group,group); picker.append(group);
      }
      groups.get(c.group).append(new Option(c.title,String(i)));
    });
    picker.disabled = !groups.size;
    root.querySelectorAll('.df-stage,.df-controls,.df-info').forEach(el => el.hidden = !groups.size);
    if (!groups.size) { get('impact-panel').hidden = true; pause(); picker.append(new Option('No matching diagrams')); return; }
    picker.value = String(index >= 0 && matches.includes(index) ? index : matches[diagramPage*size]);
    draw();
  }
  document.addEventListener('documint:api-flow',event=>{
    const index=event.detail?.index;
    if (!Number.isInteger(index)||index<0||index>=charts.length) return;
    journeyReturn=undefined;
    search.value='';populate(index);
    root.scrollIntoView({block:'start'});picker.focus({preventScroll:true});
  });
  get('page-prev').onclick=()=>{journeyReturn=undefined;populate(-1,diagramPage-1);};
  get('page-next').onclick=()=>{journeyReturn=undefined;populate(-1,diagramPage+1);};
  picker.onchange = () => { journeyReturn = undefined; draw(); };
  search.oninput = () => { journeyReturn = undefined; populate(-1); };
  for (const [path, id] of headings) {
    if (!related.has(path)) continue;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'reader-button';
    button.textContent = 'View diagrams · ' + related.get(path).length;
    button.onclick = () => {
      search.value = path;
      populate(related.get(path)[0]);
      root.scrollIntoView({block:'start'});
      picker.focus({preventScroll:true});
    };
    document.getElementById(id).after(button);
  }
  const initial = charts.findIndex(c => c.hasEdges);
  populate(initial >= 0 ? initial : Math.max(0,charts.findIndex(c => c.group === 'Symbols')));
})();
`;
