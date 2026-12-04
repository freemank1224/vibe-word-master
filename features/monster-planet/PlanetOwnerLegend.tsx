import { useMemo } from 'react';
import { formatPlanetArea, rankPlanetOwners, type PlanetOwnerMap, type PlanetDirectory } from './planetOwners';
import './planet-owner-legend.css';

interface PlanetOwnerLegendProps {
  owners: PlanetOwnerMap;
  directory?: PlanetDirectory;
  isZh: boolean;
  compact?: boolean;
  onSelectOwner?: (id: string) => void;
}
export function PlanetOwnerLegend({ owners, directory, isZh, compact = false, onSelectOwner }: PlanetOwnerLegendProps) {
  const leaders = useMemo(() => rankPlanetOwners(owners, 3, directory), [owners, directory]);
  if (!leaders.length) return null;
  return <div className={'mp-owner-legend' + (compact ? ' mp-owner-legend--compact' : '')}>
    <strong className="mp-owner-heading">{isZh ? '陆地占比前三名' : 'Top land shares'}</strong>
    <ol aria-label={isZh ? '按占全星球陆地面积比例排名' : 'Ranked by share of all planetary land'}>{leaders.map((player, index) => {
      const name = isZh ? player.nameZh : player.nameEn;
      const content = <><span className="mp-owner-rank">{index + 1}</span><i aria-hidden="true" style={{ backgroundColor: player.color }} />
        <span className="mp-owner-name">{name}</span><span className="mp-owner-share">{formatPlanetArea(player.area)}</span></>;
      return <li key={player.id} data-owner={player.id}>{onSelectOwner ?
        <button type="button" title={isZh ? `定位${name}领地` : `Locate ${name}`} onClick={() => onSelectOwner(player.id)}>{content}</button> :
        <div>{content}</div>}</li>;
    })}</ol>
  </div>;
}
