const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();

  // Capture console messages
  const consoleMessages = [];
  page.on('console', msg => {
    consoleMessages.push({ type: msg.type(), text: msg.text() });
  });

  // Capture page errors
  const pageErrors = [];
  page.on('pageerror', error => {
    pageErrors.push(error.message);
  });

  try {
    console.log('Navigating to http://localhost:8086...');
    await page.goto('http://localhost:8086', { waitUntil: 'networkidle', timeout: 30000 });

    // Dismiss the intro screen first
    console.log('Dismissing intro screen...');
    const skipButton = await page.$('button.neon-intro__skip');
    if (skipButton) {
      await skipButton.click();
      console.log('Intro dismissed');
    }

    await page.waitForTimeout(1000);

    // Handle nickname gate - use keyboard to fill and submit
    console.log('Checking for nickname gate...');
    await page.waitForTimeout(2000);

    const nicknameInput = await page.$('input[type="text"], input[placeholder*="Pseudo" i], input[placeholder*="Nickname" i]');
    if (nicknameInput) {
      console.log('Nickname gate detected, entering unique test nickname...');
      await nicknameInput.click();
      await page.waitForTimeout(100);

      const uniqueNick = 'Player' + Date.now().toString(36);
      await page.keyboard.type(uniqueNick, { delay: 50 });
      await page.waitForTimeout(200);

      await page.keyboard.press('Enter');
      console.log('Nickname submitted via Enter:', uniqueNick);

      await page.waitForTimeout(3000);
    }

    // Wait for the main menu to be visible
    await page.waitForSelector('.main-menu', { timeout: 10000 });
    console.log('Main menu loaded');

    // Get the full HTML of the main menu BEFORE clicking Skins
    const mainMenuHtmlBefore = await page.$eval('.main-menu', el => el.outerHTML);
    console.log('\nMain menu HTML length (before Skins):', mainMenuHtmlBefore.length);

    // Get all text in the main menu before clicking
    const mainMenuTextBefore = await page.$eval('.main-menu', el => el.innerText);
    console.log('\nMain menu text (before Skins, first 3000 chars):');
    console.log(mainMenuTextBefore.substring(0, 3000));

    // Click on the Skins button in the nav (sparkles icon)
    const navButtons = await page.$$('.main-menu__nav-button');
    for (const btn of navButtons) {
      const text = await btn.textContent();
      if (text && text.includes('Skins')) {
        await btn.click();
        break;
      }
    }

    console.log('\nClicked Skins button');

    // Wait for the skins panel content to load
    await page.waitForSelector('[class*="skin-card"], [class*="skinCard"], .skin-preview', { timeout: 10000 });
    console.log('Skins panel content loaded');

    await page.waitForTimeout(1000);

    // Get the full HTML of the body after clicking Skins
    const bodyHtml = await page.$eval('body', el => el.outerHTML);
    console.log('\nBody HTML length (after Skins):', bodyHtml.length);

    // Look for skin-related elements in the body
    const skinElements = await page.$$('body [class*="skin"]');
    console.log('\nElements with "skin" in class within body:', skinElements.length);
    for (const el of skinElements) {
      const html = await el.evaluate(e => e.outerHTML.substring(0, 300));
      console.log('  ', html);
    }

    // Get all text in the body
    const bodyText = await page.$eval('body', el => el.innerText);
    console.log('\nBody text (first 5000 chars):');
    console.log(bodyText.substring(0, 5000));

    // Check for Drone Prime in full page
    const droneMatches = bodyText.match(/Drone Prime/gi);
    console.log('\n"Drone Prime" matches in page text:', droneMatches ? droneMatches.length : 0);

    // Check for Mythic
    const mythicMatches = bodyText.match(/Mythic|mythique|MYTHIC/gi);
    console.log('Mythic matches:', mythicMatches ? mythicMatches.length : 0);

    // Check for chest-only
    const chestMatches = bodyText.match(/coffre|chest/i);
    console.log('Chest matches:', chestMatches ? chestMatches.length : 0);

    // Print console messages (only errors and warnings)
    console.log('\n--- Console Errors/Warnings ---');
    const errorWarnings = consoleMessages.filter(m => m.type === 'error' || m.type === 'warning');
    if (errorWarnings.length === 0) {
      console.log('No console errors or warnings!');
    } else {
      errorWarnings.forEach(msg => {
        console.log(`[${msg.type}] ${msg.text}`);
      });
    }

    // Print page errors
    console.log('\n--- Page Errors ---');
    if (pageErrors.length === 0) {
      console.log('No page errors!');
    } else {
      pageErrors.forEach(err => console.log(err));
    }

  } catch (error) {
    console.error('Error during verification:', error.message);
  } finally {
    await browser.close();
  }
})();