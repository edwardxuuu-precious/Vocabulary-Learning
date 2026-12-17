import { useId } from 'react';
import { visualTheme } from '../shared/visual-theme';
import { starterCompanions } from '../shared/companion-unlocks';

export type Collection = 'test'|'library'|'growth';

function RaceFlag(){
  const id=useId();
  const fill=(name:string)=>`url(#${id}${name})`;
  return <svg viewBox="0 0 180 160" fill="none">
    <defs>
      <linearGradient id={id+'pole'}><stop stopColor="#214074"/><stop offset=".45" stopColor="#719CD5"/><stop offset=".65" stopColor="#424E85"/><stop offset="1" stopColor="#142349"/></linearGradient>
      <linearGradient id={id+'cloth'} x1="0" y1="1" x2=".6" y2="0"><stop stopColor="#FF6F37"/><stop offset=".6" stopColor="#FFA727"/><stop offset="1" stopColor="#FFE266"/></linearGradient>
      <linearGradient id={id+'light'}><stop stopColor="#FFF" stopOpacity="0"/><stop offset=".15" stopColor="#FFF" stopOpacity=".3"/><stop offset=".45" stopColor="#FFF" stopOpacity="0"/><stop offset=".78" stopColor="#224573" stopOpacity=".23"/><stop offset="1" stopColor="#FFF" stopOpacity=".08"/></linearGradient>
      <linearGradient id={id+'base'} x2="0" y2="1"><stop stopColor="#6AA7FA"/><stop offset=".26" stopColor="#366DEB"/><stop offset="1" stopColor="#1B358C"/></linearGradient>
    </defs>
    <path d="M26 135h94l-7-10a15 15 0 0 0-12-6H53a15 15 0 0 0-12 6z" fill="#6B96DB"/>
    <path d="M26 133l15-10h64l13 10v7H26z" fill={fill('base')}/>
    <path d="M25 136h95v7H25z" fill="#213568"/>
    <path d="M36 133h70" stroke="#B6E7FF" strokeWidth="3"/>
    <g transform="rotate(12 84 78)">
      <path d="M63 32C98 6 117 49 152 22l-5 64c-30 27-54-18-84 8Z" fill="#263F88"/>
      <path d="M63 27C98 1 117 44 152 17l-5 64c-30 27-54-18-84 8Z" fill="#FAFCFF" stroke="#C7E7FF" strokeWidth="2" strokeLinejoin="round"/>
      <path d="M63 26q11-8 22-7v21q-11-1-22 6zM85 40q9 0 22 5v21q-12-5-22-5zM107 24q14 5 22 3l-1 21q-10 1-21-3zM129 48q12-1 21-9l-2 21q-10 7-21 8zM63 67q11-7 22-6v21q-10-2-22 7zM107 66q13 4 20 2l-1 21q-10 0-20-3z" fill="#1C345F"/>
      <path d="M63 27C98 1 117 44 152 17l-5 64c-30 27-54-18-84 8Z" fill={fill('light')}/>
      <rect x="57" y="20" width="10" height="109" rx="5" fill={fill('pole')}/>
      <circle cx="62" cy="20" r="9" fill={fill('cloth')}/>
      <path d="M59 17l3-2" stroke="#fff7ce" strokeWidth="3" strokeLinecap="round"/>
    </g>
    <path d="M82 111l14-18h29l-10 12h21l-37 41 8-25H85z" fill="#D85319" stroke="#DB6420" strokeWidth="3" strokeLinejoin="round"/>
    <path d="M82 108l14-20h30l-12 16h22l-35 36 7-24H82z" fill={fill('cloth')} stroke="#FFF1A8" strokeWidth="2" strokeLinejoin="round"/>
    <path d="M38 37h-9m7 9H16m17 9h-8" stroke="white" strokeWidth="4" strokeLinecap="round"/>
  </svg>;
}

function Trophy(){
  const id=useId();
  const fill=(name:string)=>`url(#${id}${name})`;
  return <svg viewBox="0 0 180 160" fill="none">
    <defs>
      <linearGradient id={id+'bowl'}>
        <stop stopColor="#CB5A10"/><stop offset=".12" stopColor="#F99A16"/><stop offset=".3" stopColor="#FFE566"/>
        <stop offset=".44" stopColor="#FFF199"/><stop offset=".65" stopColor="#FFB21F"/><stop offset=".85" stopColor="#EE7311"/><stop offset="1" stopColor="#FFD952"/>
      </linearGradient>
      <linearGradient id={id+'edge'} x2="0" y2="1"><stop stopColor="#FFFBD4"/><stop offset=".33" stopColor="#FFEB71"/><stop offset=".8" stopColor="#FFAF23"/><stop offset="1" stopColor="#C46210"/></linearGradient>
      <linearGradient id={id+'stone'}><stop stopColor="#162A54"/><stop offset=".3" stopColor="#5070AD"/><stop offset="1" stopColor="#162C59"/></linearGradient>
      <path id={id+'handle'} d="M51 43H27Q31 87 70 85"/>
      <path id={id+'star'} d="m90 40 7.5 14.5 16 2.4L102 68l2.5 16-14.5-7.5L75.5 84 78 68 66.5 57l16-2.5Z"/>
    </defs>
    <g transform="rotate(9 90 77)">
      {[false,true].map(mirror=><g key={String(mirror)} transform={mirror?'translate(180) scale(-1 1)':undefined} strokeLinejoin="round">
        <use href={'#'+id+'handle'} stroke="#CF610A" strokeWidth="12"/>
        <use href={'#'+id+'handle'} stroke={fill('edge')} strokeWidth="10" y="-2"/>
      </g>)}
      <path d="M81 93q4 20-16 23h50q-20-3-16-23" fill={fill('bowl')}/>
      <path d="M43 27C45 76 59 99 90 100c31-1 45-24 47-73Z" fill="#CD5908"/>
      <path d="M43 24C45 73 59 96 90 97c31-1 45-24 47-73Z" fill={fill('bowl')}/>
      <path d="M55 34q4 33 19 48Q64 61 65 34Z" fill="#FFFFED" opacity=".64"/>
      <rect x="38" y="19" width="104" height="13" rx="6.5" fill={fill('edge')}/>
      <rect x="43" y="20" width="78" height="3" rx="1.5" fill="#FFFFE2"/>
      <use href={'#'+id+'star'} y="3" fill="#FFF09E" strokeWidth="6" strokeLinejoin="round" stroke="#FFF09E"/>
      <use href={'#'+id+'star'} fill="#C36207" stroke="#C36207" strokeWidth="4" strokeLinejoin="round"/>
      <use href={'#'+id+'star'} fill="#FF9D10" transform="translate(18 13) scale(.8)"/>
      <rect x="60" y="112" width="60" height="8" rx="4" fill={fill('edge')}/>
      <path d="M55 120H125L130 142H50Z" fill={fill('stone')}/>
      <rect x="68" y="124" width="44" height="12" rx="3" fill={fill('bowl')}/>
      <rect x="45" y="140" width="90" height="6" rx="3" fill="#132449"/>
    </g>
  </svg>;
}

export function CollectionArt({kind}:{kind:Collection}){
  return <span className="collection-art" data-art={kind} aria-hidden="true">
    {kind==='test'?<RaceFlag/>:kind==='growth'?<Trophy/>:
      <span className="collection-pair">{[...starterCompanions].reverse().map(id=>
        <span key={id}><img draggable={false} src={visualTheme.characters[id].image} alt=""/></span>)}</span>}
  </span>;
}
