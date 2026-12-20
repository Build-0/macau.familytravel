function memberAppearance(member) {
  switch (member) {
    case '全家共用': return { label: '共用', icon: 'luggage' }
    case '大人': return { label: member, icon: 'adult' }
    case '仁仁': return { label: member, icon: 'child' }
    case '德德': return { label: member, icon: 'baby' }
    case '仁德共用': return { label: '兄弟', icon: 'siblings' }
    default: return { label: member, icon: 'adult' }
  }
}

export function FilterGlyph({ name, className = '' }) {
  const paths = {
    users: <><circle cx="9" cy="7" r="3" /><path d="M3 20v-2a6 6 0 0 1 12 0v2M16 4.5a3 3 0 0 1 0 5.9M17 13a5 5 0 0 1 4 5v2" /></>,
    backpack: <><rect x="5" y="6" width="14" height="15" rx="3" /><path d="M9 6V4a3 3 0 0 1 6 0v2M5 11H3v7h2m14-7h2v7h-2M8 13h8v5H8z" /></>,
    luggage: <><rect x="5" y="7" width="14" height="14" rx="2" /><path d="M9 7V4h6v3M9 10v7M15 10v7" /></>,
    adult: <><circle cx="12" cy="7" r="4" /><path d="M4 21v-2a8 8 0 0 1 16 0v2" /></>,
    child: <><circle cx="12" cy="12" r="9" /><path d="M8 10h.01M16 10h.01M8.5 14a4 4 0 0 0 7 0" /></>,
    baby: <><path d="M12 3a9 9 0 1 0 9 9A9 9 0 0 0 12 3c-2 0-3 3-1 4 1 .5 2 0 2-1" /><path d="M8 11h.01M16 11h.01M9 15c1.5 2 4.5 2 6 0" /></>,
    siblings: <><circle cx="7" cy="8" r="3" /><circle cx="17" cy="8" r="3" /><path d="M2 20v-2a5 5 0 0 1 10 0v2M12 20v-2a5 5 0 0 1 10 0v2" /></>,
    calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18M8 14h2m4 0h2m-8 3h2" /></>,
    list: <><path d="M8 5h13M8 12h13M8 19h13M3 5h.01M3 12h.01M3 19h.01" /></>,
    grid: <><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></>,
    filter: <><path d="M4 6h16M7 12h10M10 18h4" /></>,
    chevron: <path d="m6 9 6 6 6-6" />,
    search: <><circle cx="11" cy="11" r="7" /><path d="m16 16 5 5" /></>,
    close: <path d="m6 6 12 12M18 6 6 18" />,
    print: <><path d="M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2" /><path d="M6 14h12v7H6z" /></>,
  }
  return <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>
}

export function MemberFilter({ members = [], value, onChange }) {
  return (
    <div className="pp-member-icons" role="group" aria-label="成員篩選">
      <button type="button" className={'pp-member-icon' + (value === '' ? ' on' : '')}
        aria-pressed={value === ''} aria-label="全部成員" onClick={() => onChange('')}>
        <span className="pp-member-tile"><FilterGlyph name="users" /></span>
        <span className="pp-member-label">全部</span>
      </button>
      {members.map((m) => {
        const appearance = memberAppearance(m)
        return (
          <button type="button" key={m} className={'pp-member-icon' + (value === m ? ' on' : '')}
            aria-pressed={value === m} aria-label={m} onClick={() => onChange(m)}>
            <span className="pp-member-tile"><FilterGlyph name={appearance.icon} /></span>
            <span className="pp-member-label">{appearance.label}</span>
          </button>
        )
      })}
    </div>
  )
}
