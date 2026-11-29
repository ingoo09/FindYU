// Orthographic drawing: all buildings, windows and paths share the same projection.
const p = (x,y,z=0) => [251+(x-y)*1.42,171+(x+y)*.60-z*1.02];
const points = (coords) => coords.map(c=>p(...c).join(',')).join(' ');
function Face({coords,fill,stroke='#9ab4c6',weight=.9}) {return <polygon points={points(coords)} fill={fill} stroke={stroke} strokeWidth={weight} strokeLinejoin="round"/>}
function Block({x,y,w,d,z=0,h=10,colors=['#526f85','#344e65','#69889a']}) {return <>
  <Face coords={[[x,y+d,z],[x+w,y+d,z],[x+w,y+d,z+h],[x,y+d,z+h]]} fill={colors[0]}/>
  <Face coords={[[x+w,y,z],[x+w,y+d,z],[x+w,y+d,z+h],[x+w,y,z+h]]} fill={colors[1]}/>
  <Face coords={[[x,y,z+h],[x+w,y,z+h],[x+w,y+d,z+h],[x,y+d,z+h]]} fill={colors[2]}/>
</>}
function Hall({x,y,w,d,h,rows=2}){return <>
  <Block x={x-2} y={y-2} w={w+4} d={d+4} h={3}/><Block x={x} y={y} w={w} d={d} z={3} h={h}/>
  {Array.from({length:rows},(_,r)=>Array.from({length:Math.floor(w/8)},(_,i)=>{
    const left=x+3+8*i, z=7+r*13;return <Face key={`${r}-${i}`} coords={[[left,y+d,z],[left+4.2,y+d,z],[left+4.2,y+d,z+7],[left,y+d,z+7]]} fill="#223b50" stroke="#acc6d5" weight={.6}/>;
  }))}
  {Array.from({length:Math.floor(d/7)},(_,i)=>{const v=y+2+i*7;return <Face key={i} coords={[[x+w,v,7],[x+w,v+3.4,7],[x+w,v+3.4,h-2],[x+w,v,h-2]]} fill="#1e3449" stroke="#89abbd" weight={.7}/>})}
  <Block x={x-1.5} y={y-1.5} w={w+3} d={d+3} z={h+3} h={2.5}/>
  <Block x={x+3} y={y+3} w={w-6} d={d-6} z={h+5.5} h={1.5} colors={['#526d7e','#344b5f','#5a758a']}/>
</>}
function Tree({x,y,s=1}){const [cx,cy]=p(x,y);return <g transform={`translate(${cx} ${cy}) scale(${s})`}><ellipse cy="0" rx="9" ry="3.6" fill="#132d3a"/><path d="M0 0v-19" stroke="#99b6ac" strokeWidth="2"/><path d="m0-30 8 17-5-1 6 7-9 3-9-4 5-7-4 1Z" fill="#466e70" stroke="#88a99e" strokeWidth="1"/><path d="M0-28v23l8-2-5-7 5 1z" fill="#2f555d"/></g>}
function Pin({x,y,scale=1}){return <g transform={`translate(${x} ${y}) scale(${scale})`}><ellipse rx="12" ry="3.4" fill="#9de8c6" opacity=".38"/><path d="M0-1C-2-5-15-18-15-29a15 15 0 0 1 30 0C15-18 2-5 0-1Z" fill="#99edc4" stroke="#ccffe1" strokeWidth="1.2"/><circle cy="-29" r="5.8" fill="#23473f"/></g>}
export default function CampusMap(){return <svg className="campus-map" aria-hidden="true" viewBox="0 0 510 288" fill="none">
  <g stroke="#566e82" opacity=".29" strokeWidth=".7">{Array.from({length:17},(_,i)=>{const n=(i-8)*18; return <g key={n}><polyline points={points([[-170,n],[170,n]])}/><polyline points={points([[n,-170],[n,170]])}/></g>})}</g>
  <Block x={-103} y={-61} w={205} d={122} h={3.8} z={-4} colors={['#354f62','#2a4054','#314a5e']}/>
  <g stroke="#7590a1" strokeWidth=".9" fill="none">{[-57,-19,23,56].map(y=><polyline key={y} points={points([[-100,y],[98,y]])}/>)}{[-96,-48,7,57,95].map(x=><polyline key={x} points={points([[x,-58],[x,59]])}/>)}</g>
  <Tree x={-94} y={-40}/><Tree x={-94} y={-18} s={.75}/>
  <Hall x={-80} y={-43} w={55} d={22} h={26}/><Hall x={-24} y={-44} w={16} d={23} h={47} rows={3}/>
  <Hall x={7} y={-49} w={72} d={26} h={31}/><Hall x={-90} y={9} w={34} d={25} h={19} rows={1}/>
  <Tree x={-39} y={9}/><Tree x={-40} y={21} s={.75}/>
  <polyline points={points([[-75,39],[-58,39],[-58,49],[-13,49],[-13,0],[69,0],[69,13]])} stroke="#a3f0ce" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="3.5 4.5"/>
  <Hall x={11} y={12} w={49} d={28} h={21} rows={1}/>
  <Block x={20} y={16} w={26} d={12} z={27} h={5}/>
  <Tree x={85} y={-4}/><Tree x={88} y={8} s={.78}/><Tree x={81} y={38}/><Tree x={-12} y={56} s={.8}/>
  <Pin x={p(-75,39)[0]} y={p(-75,39)[1]} scale={.78}/><Pin x={p(46,-40,40)[0]} y={p(46,-40,40)[1]} scale={1.22}/>
</svg>}
