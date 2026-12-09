/**
 * 点阵定位销（7 × 9 位图）。
 *
 * 侧栏的「按地点浏览」此前是线稿三折地图 —— 与地图底图的点阵语言各说各话。
 * 换成点阵销钉后，入口与它打开的那张地图用的是同一种颗粒。
 *
 * 单独成一个文件，是因为它同时被侧栏（入口行）和地图页标题使用：
 * 留在 `DotField` 里会让侧栏这条首屏必经路径顺带拉进 45 kB 的陆地掩码。
 */
const PIN_BITMAP = [
  '..###..',
  '.#####.',
  '#######',
  '##...##',
  '##...##',
  '#######',
  '.#####.',
  '..###..',
  '...#...',
];

const PIN_PATH = (() => {
  const size = 0.78;
  const inset = (1 - size) / 2;
  let out = '';
  PIN_BITMAP.forEach((line, row) => {
    line.split('').forEach((ch, col) => {
      if (ch !== '#') return;
      out += `M${col + inset} ${row + inset}h${size}v${size}h${-size}z`;
    });
  });
  return out;
})();

export const DotPinIcon = ({ size = 18 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 7 9" fill="none" aria-hidden="true">
    <path d={PIN_PATH} fill="currentColor" />
  </svg>
);

export default DotPinIcon;
