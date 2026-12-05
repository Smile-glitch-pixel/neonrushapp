const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ headless: false });
  const page = await browser.newPage();
  
  page.on('console', msg => console.log('🎮', msg.text()));
  page.on('pageerror', err => console.error('❌', err.message));
  
  // 1. Page d'auth directe
  console.log('📍 Aller sur /auth...');
  await page.goto('http://localhost:8086/auth', { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);
  
  // Lister tous les inputs visibles
  const inputs = await page.$$eval('input', els => 
    els.map(el => ({
      type: el.type,
      name: el.name,
      placeholder: el.placeholder,
      id: el.id,
      class: el.className,
      value: el.value
    }))
  );
  console.log('📋 Inputs trouvés sur /auth:', JSON.stringify(inputs, null, 2));
  
  // 2. Aussi tester page profil via menu principal
  console.log('\n📍 Aller sur page principale puis cliquer Profil...');
  await page.goto('http://localhost:8086', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);
  
  // Cliquer bouton Profil (user-round icon)
  const profilBtn = await page.$('button:has(svg.lucide-user-round)');
  if (profilBtn) {
    await profilBtn.click();
    await page.waitForTimeout(2000);
    const profilInputs = await page.$$eval('input', els => 
      els.map(el => ({
        type: el.type,
        name: el.name,
        placeholder: el.placeholder,
        id: el.id,
        class: el.className
      }))
    );
    console.log('📋 Inputs sur page Profil:', JSON.stringify(profilInputs, null, 2));
  } else {
    console.log('❌ Bouton Profil non trouvé');
  }
  
  await browser.close();
})();
