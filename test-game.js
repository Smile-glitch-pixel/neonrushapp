const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ headless: false });
  const page = await browser.newPage();
  
  // Écouter console.log du jeu
  page.on('console', msg => console.log('🎮', msg.text()));
  page.on('pageerror', err => console.error('❌', err.message));
  
  await page.goto('http://localhost:8084', { waitUntil: 'networkidle' });
  console.log('✅ Page chargée');
  
  // Attendre le bouton "Jouer" et cliquer
  await page.waitForSelector('button.main-menu__play', { timeout: 10000 });
  await page.click('button.main-menu__play');
  console.log('✅ Clic sur Jouer');
  
  // Attendre que le canvas de jeu soit visible et actif
  await page.waitForSelector('canvas', { state: 'visible', timeout: 10000 });
  console.log('✅ Canvas jeu visible');
  
  // Simuler une partie : mouvements souris/clavier pendant 10s
  const canvas = await page.$('canvas');
  const box = await canvas.boundingBox();
  
  // Mouvement souris au centre
  await page.mouse.move(box.x + box.width/2, box.y + box.height/2);
  await page.mouse.down();
  
  // Bouger pendant 10 secondes
  for (let i = 0; i < 100; i++) {
    await page.mouse.move(
      box.x + box.width/2 + (Math.random() - 0.5) * 200,
      box.y + box.height/2 + (Math.random() - 0.5) * 200
    );
    await page.waitForTimeout(100);
  }
  
  await page.mouse.up();
  console.log('✅ Partie simulée 10s');
  
  // Vérifier score
  const score = await page.locator('.font-display.text-3xl').first().textContent();
  console.log('📊 Score final:', score);
  
  await browser.close();
})();
