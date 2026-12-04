import { useMemo, type KeyboardEvent, type PointerEvent } from 'react';
import { formatPlanetArea, getPlanetOwner, rankPlanetOwners, type PlanetOwnerMap, type PlanetDirectory } from './planetOwners';
import './planet-territory-ranking.css';

interface PlanetTerritoryRankingProps {
  owners: PlanetOwnerMap;
  viewerId?: string;
  directory?: PlanetDirectory;
  isZh: boolean;
}

function closeWithEscape(event: KeyboardEvent<HTMLDetailsElement>) {
  const details = event.currentTarget;
  if (event.key !== 'Escape' || !details.open) return;
  event.preventDefault();
  event.stopPropagation();
  details.open = false;
  details.querySelector('summary')?.focus({ preventScroll: true });
}

function keepAnswerFocus(event: PointerEvent<HTMLElement>) {
  const focused = event.currentTarget.ownerDocument.activeElement;
  if (event.pointerType === 'mouse' && event.button === 0 && focused?.id === 'mp-answer' &&
      focused.closest('.mp-sidebar')?.contains(event.currentTarget)) {
    event.preventDefault();
  }
}

export function PlanetTerritoryRanking({ owners, isZh, viewerId = 'mine', directory }: PlanetTerritoryRankingProps) {
  const players = useMemo(() => rankPlanetOwners(owners, Infinity, directory), [owners, directory]);
  const myIndex = players.findIndex(player => player.id === viewerId);
  const mine = players[myIndex] ?? getPlanetOwner(viewerId, directory);
  const myDots = players[myIndex]?.area ?? 0;
  const title = isZh ? '领地总榜' : 'Territory rankings';
  const self = isZh ? '我' : 'You';

  return (
    <details className="mp-territory-ranking" onKeyDown={closeWithEscape}>
      <summary onPointerDown={keepAnswerFocus}>
        <strong className="mp-territory-title">{title}</strong>
        <span className="mp-territory-chevron" aria-hidden="true" />
        <span className="mp-territory-mine">
          <strong className="mp-territory-position">
            {myIndex < 0 ? (isZh ? '未上榜' : 'Unranked') : `#${myIndex + 1}`}
          </strong>
          <span className="mp-territory-owner">
            <i aria-hidden="true" style={{ backgroundColor: mine.color }} />
            <span className="mp-territory-name">{!directory || directory.has(viewerId) ? (isZh ? mine.nameZh : mine.nameEn) : (isZh ? '我的领地' : 'My territory')}</span>
            <small>{self}</small>
          </span>
          <span className="mp-territory-number">{myDots} <small>{isZh ? '点' : 'dots'}</small></span>
          <span className="mp-territory-number">{formatPlanetArea(myDots)}</span>
        </span>
      </summary>
      <div className="mp-territory-scroll" tabIndex={0} role="region" aria-label={title}>
        {players.length ? (
          <table>
            <caption className="mp-territory-sr">{isZh ? '所有有领地的玩家' : 'All players with territory'}</caption>
            <colgroup><col className="mp-territory-rank-col" /><col /><col className="mp-territory-count-col" /><col className="mp-territory-share-col" /></colgroup>
            <thead><tr>
              <th scope="col">{isZh ? '名次' : 'Rank'}</th>
              <th scope="col">{isZh ? '领主' : 'Player'}</th>
              <th scope="col">{isZh ? '圆点' : 'Dots'}</th>
              <th scope="col">{isZh ? '陆地占比' : 'Land share'}</th>
            </tr></thead>
            <tbody>{players.map((player, index) => {
              const name = isZh ? player.nameZh : player.nameEn;
              return <tr key={player.id} data-owner={player.id} data-current={player.id === viewerId || undefined}>
                <td>{index + 1}</td>
                <th scope="row"><span className="mp-territory-owner">
                  <i aria-hidden="true" style={{ backgroundColor: player.color }} />
                  <span className="mp-territory-name" title={name}>{name}</span>
                  {player.id === viewerId && <small>{self}</small>}
                </span></th>
                <td>{player.area}</td><td>{formatPlanetArea(player.area)}</td>
              </tr>;
            })}</tbody>
          </table>
        ) : <p>{isZh ? '还没有玩家占领陆地点。' : 'No players hold land yet.'}</p>}
      </div>
    </details>
  );
}
