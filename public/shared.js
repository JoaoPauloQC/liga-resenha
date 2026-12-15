// Compartilhado entre servidor e navegador: posições e formações (x/y em % do campo; y=0 é o ataque).
(function (root) {
  const POSITIONS = ['GOL', 'LD', 'ZAG', 'LE', 'VOL', 'MC', 'MEI', 'MD', 'ME', 'PD', 'PE', 'ATA'];
  const s = (pos, x, y) => ({ pos, x, y });
  const back4 = [s('GOL', 50, 91), s('LD', 86, 70), s('ZAG', 62, 76), s('ZAG', 38, 76), s('LE', 14, 70)];
  const FORMATIONS = {
    '4-3-3': [...back4, s('MC', 68, 52), s('MC', 32, 52), s('MEI', 50, 40), s('PD', 82, 20), s('PE', 18, 20), s('ATA', 50, 11)],
    '4-4-2': [...back4, s('MD', 86, 44), s('MC', 61, 50), s('MC', 39, 50), s('ME', 14, 44), s('ATA', 62, 14), s('ATA', 38, 14)],
    '4-2-3-1': [...back4, s('VOL', 62, 58), s('VOL', 38, 58), s('PD', 82, 32), s('MEI', 50, 34), s('PE', 18, 32), s('ATA', 50, 11)],
    '4-1-2-1-2': [...back4, s('VOL', 50, 60), s('MC', 70, 46), s('MC', 30, 46), s('MEI', 50, 32), s('ATA', 62, 13), s('ATA', 38, 13)],
    '3-5-2': [s('GOL', 50, 91), s('ZAG', 72, 75), s('ZAG', 50, 78), s('ZAG', 28, 75), s('MD', 88, 46), s('VOL', 50, 58), s('MC', 67, 44), s('MC', 33, 44), s('ME', 12, 46), s('ATA', 62, 14), s('ATA', 38, 14)],
    '3-4-3': [s('GOL', 50, 91), s('ZAG', 72, 75), s('ZAG', 50, 78), s('ZAG', 28, 75), s('MD', 86, 48), s('MC', 61, 52), s('MC', 39, 52), s('ME', 14, 48), s('PD', 80, 20), s('ATA', 50, 12), s('PE', 20, 20)],
    '5-3-2': [s('GOL', 50, 91), s('LD', 89, 64), s('ZAG', 69, 75), s('ZAG', 50, 78), s('ZAG', 31, 75), s('LE', 11, 64), s('MC', 68, 46), s('VOL', 50, 54), s('MC', 32, 46), s('ATA', 62, 14), s('ATA', 38, 14)],
  };
  const api = { POSITIONS, FORMATIONS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LR = api;
})(this);
