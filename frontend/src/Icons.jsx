const paths = {
  camera: <><path d="M4 7h3l2-3h6l2 3h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13" r="3.5"/></>,
  search: <><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></>,
  pin: <><path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2.3"/></>,
  plus: <><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8v8m-4-4h8"/></>,
  grid: <><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></>,
  phone: <><rect x="6" y="2" width="12" height="20" rx="3"/><path d="M10 18h4"/></>,
  buds: <><path d="M8 5a4 4 0 1 0 0 8v5a1.6 1.6 0 0 0 3.2 0V8.5A3.5 3.5 0 0 0 8 5ZM16 5a4 4 0 1 1 0 8v5a1.6 1.6 0 0 1-3.2 0V8.5A3.5 3.5 0 0 1 16 5Z"/></>,
  wallet:<><path d="M4 7V5l12-3 1 5M4 7h14a2 2 0 0 1 2 2v10H5a2 2 0 0 1-2-2V8a1 1 0 0 1 1-1Z"/><path d="M20 12h-5v4h5"/></>,
  box:<><path d="m12 2 9 5v10l-9 5-9-5V7l9-5Zm0 10 9-5m-9 5L3 7m9 5v10M8 4.5l9 5"/></>,
  clock:<><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
  chevron:<path d="m7 10 5 5 5-5"/>,
  sort:<><path d="M7 4v16l-3-3m3 3 3-3M13 6h7m-7 5h5m-5 5h3"/></>,
  arrow:<><path d="M5 12h14m-6-6 6 6-6 6"/></>,
};
export function Icon({name,size=18}) { return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg> }
export function BrandMark() {return <svg aria-hidden="true" width="32" height="34" viewBox="0 0 32 34"><path fill="#198463" d="M16 1C8.1 1 3 6.7 3 13.6c0 8.1 9.9 17.2 13 19.4 3.1-2.2 13-11.3 13-19.4C29 6.7 23.9 1 16 1Z"/><path fill="#a4f1ce" d="M11 8h11v4H15v3h5v4h-5v5l-4-4z"/></svg>}
