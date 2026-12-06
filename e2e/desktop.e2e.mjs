import assert from "node:assert/strict";
import { rm, writeFile, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { access } from "node:fs/promises";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { test, before, after } from "node:test";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { Builder, By, Capabilities, Select, until } from "selenium-webdriver";

const repositoryRoot = process.cwd();
const toolsDirectory = resolve(repositoryRoot, "src-tauri/target/e2e-tools/bin");
const appBinary = resolve(repositoryRoot, "src-tauri/target/debug/etracker.exe");
const testDataDirectory = resolve(repositoryRoot, "src-tauri/target/debug/etracker-e2e-data");
const scannedPdfPath = resolve(repositoryRoot, "src/features/imports/fixtures/scanned-statement.pdf");
const protectedPdfPath = resolve(repositoryRoot, "src/features/imports/fixtures/protected-statement.pdf");
const tauriDriverBinary = resolve(toolsDirectory, "tauri-driver.exe");
const webDriverPort = 54231;
const nativeDriverPort = 54232;
const temporaryFiles = new Set();
let tauriDriver;
let driver;

before(async () => {
  if (resolve(testDataDirectory) !== resolve(repositoryRoot, "src-tauri/target/debug/etracker-e2e-data")) {
    throw new Error("Refusing to clear an unexpected E2E app-data directory.");
  }

  for (const requiredPath of [
    appBinary,
    tauriDriverBinary,
    resolve(toolsDirectory, "msedgedriver.exe"),
    scannedPdfPath,
    protectedPdfPath,
  ]) {
    try {
      await access(requiredPath);
    } catch {
      const setupHint = requiredPath.includes("e2e-tools")
        ? "Run npm run setup:e2e."
        : "Check the E2E build and fixture files.";
      throw new Error(`E2E prerequisite missing: ${requiredPath}. ${setupHint}`);
    }
  }

  await rm(testDataDirectory, { recursive: true, force: true });

  tauriDriver = spawn(tauriDriverBinary, [
    "--port", String(webDriverPort),
    "--native-port", String(nativeDriverPort),
    "--native-driver", resolve(toolsDirectory, "msedgedriver.exe"),
  ], {
    cwd: toolsDirectory,
    windowsHide: true,
    stdio: "inherit",
    env: {
      ...process.env,
      PATH: `${toolsDirectory}${process.env.PATH ? `${process.env.PATH.includes(";") ? ";" : ":"}${process.env.PATH}` : ""}`,
      MSEDGEDRIVER_TELEMETRY_OPTOUT: "1",
    },
  });
  let driverExit = null;
  tauriDriver.on("error", (error) => { driverExit = error.message; });
  tauriDriver.on("exit", (code, signal) => { driverExit = `code ${code}, signal ${signal}`; });

  let ready = false;
  let lastStatus = "no HTTP response";
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (driverExit) throw new Error(`tauri-driver exited before becoming ready (${driverExit})`);
    try {
      const response = await fetch(`http://127.0.0.1:${webDriverPort}/status`);
      const body = await response.text();
      lastStatus = `HTTP ${response.status}: ${body.slice(0, 500)}`;
      if (response.ok) { ready = true; break; }
    } catch (error) { lastStatus = error.message; /* Wait for tauri-driver to bind its local port. */ }
    await delay(500);
  }
  assert.ok(ready, `tauri-driver did not become ready on port ${webDriverPort} (${lastStatus}); check that the port is available and the Edge driver is installed`);

  const capabilities = new Capabilities();
  capabilities.set("tauri:options", { application: appBinary });
  capabilities.setBrowserName("wry");
  driver = await new Builder()
    .usingServer(`http://127.0.0.1:${webDriverPort}/`)
    .withCapabilities(capabilities)
    .build();
  await driver.wait(async () => {
    const buttons = await driver.findElements(By.xpath("//nav//button[normalize-space()='Dashboard']"));
    for (const button of buttons) if (await button.isDisplayed()) return true;
    return false;
  }, 60_000);
});

after(async () => {
  try {
    if (driver) await driver.quit();
  } finally {
    if (tauriDriver && !tauriDriver.killed) tauriDriver.kill();
    await Promise.all([...temporaryFiles].map((path) => unlink(path).catch(() => {})));
  }
});

test("creates isolated accounts, posts income and transfers with a separate fee", async () => {
  const suffix = randomUUID().slice(0, 8);
  const checking = `E2E Checking ${suffix}`;
  const savings = `E2E Savings ${suffix}`;
  const foodCategory = `E2E Food ${suffix}`;
  const travelCategory = `E2E Travel ${suffix}`;
  const incomeDescription = `E2E income ${suffix}`;
  const importDescription = `E2E imported expense ${suffix}`;
  const correctedImportDescription = `E2E corrected statement row ${suffix}`;
  const statementPath = join(tmpdir(), `etracker-${suffix}.csv`);
  const budgetPlanPath = join(tmpdir(), `etracker-budget-${suffix}.csv`);
  const accountListPath = join(tmpdir(), `etracker-accounts-${suffix}.csv`);

  async function writeTemporaryFile(path, contents) {
    temporaryFiles.add(path);
    await writeFile(path, contents, "utf8");
  }

  async function navigateTo(page) {
    const buttons = await driver.findElements(By.xpath(`//nav//button[normalize-space()='${page}']`));
    for (const button of buttons) {
      if (await button.isDisplayed()) {
        await button.click();
        return;
      }
    }
    throw new Error(`No visible navigation control for ${page}.`);
  }

  async function clickCentered(element) {
    await driver.executeScript("arguments[0].scrollIntoView({ block: 'center', inline: 'nearest' });", element);
    await element.click();
  }

  async function createAccount(name, type, customType) {
    await navigateTo("Accounts");
    await driver.wait(until.elementLocated(By.xpath("//h1[normalize-space()='Accounts & Balance Portfolio']")), 15_000);
    const addAccountButton = await driver.findElements(By.xpath("//button[contains(normalize-space(.), 'New account')]"));
    await addAccountButton[0].click();
    await driver.findElement(By.id("account-name")).sendKeys(name);
    await new Select(await driver.findElement(By.id("account-type"))).selectByValue(type);
    if (type === "other") {
      await driver.findElement(By.id("account-type-detail")).sendKeys(customType);
    }
    await driver.findElement(By.xpath("//div[@role='dialog']//button[normalize-space()='Create account']")).click();
    await driver.wait(until.elementLocated(By.xpath(`//main//*[normalize-space()='${name}']`)), 15_000).catch(async (error) => {
      throw new Error(`${error.message}; accounts screen: ${await driver.findElement(By.css("main")).getText()}`);
    });
  }

  async function createExpenseCategory(name, identifyingPhrase = `${name} merchant`) {
    await navigateTo("Categories");
    await driver.wait(until.elementLocated(By.xpath("//h1[normalize-space()='Categories']")), 15_000);
    await driver.findElement(By.css("input[aria-label='Category name']")).sendKeys(name);
    await new Select(await driver.findElement(By.css("select[aria-label='Category type']"))).selectByValue("expense");
    await driver.findElement(By.css("input[aria-label='Identifying phrases']")).sendKeys(identifyingPhrase);
    await driver.findElement(By.xpath("//button[normalize-space()='Add category']")).click();
    await driver.wait(until.elementLocated(By.xpath(`//li[.//span[normalize-space()='${name}']]`)), 15_000);
  }

  async function openTransactionEntry() {
    const form = await driver.findElements(By.css("#transaction-entry form"));
    if (form.length === 0) {
      await driver.findElement(By.xpath("//section[@id='transaction-entry']//button[normalize-space()='New transaction']")).click();
    }
    await driver.wait(until.elementLocated(By.css("#transaction-entry form select")), 15_000);
  }

  async function openReviewRows() {
    const summary = await driver.findElement(By.xpath("//summary[starts-with(normalize-space(), 'Review rows (optional)')]"));
    const details = await summary.findElement(By.xpath(".."));
    if (!(await details.getAttribute("open"))) await summary.click();
  }

  async function selectStatementFile(path) {
    const fileInput = By.css("input[aria-label='Statement file']");
    await driver.wait(async () => {
      const inputs = await driver.findElements(fileInput);
      return inputs.length > 0 && inputs[0].isEnabled();
    }, 15_000);
    await driver.findElement(fileInput).sendKeys(path);
  }

  await createAccount(checking, "bank");
  await createAccount(savings, "other", "Savings wallet");
  const importedAccount = `E2E Imported Wallet ${suffix}`;
  await writeTemporaryFile(accountListPath, `Account Name,Account Number,Type,Institution,Opening Balance,Opening Date,Currency\n${checking},123456789012,bank,,,,KES\n${importedAccount},987654321098,mobile money,M-Pesa,12.50,2026-11-01,KES\n`);
  await navigateTo("Accounts");
  await driver.findElement(By.xpath("//summary[normalize-space()='Import account list']")).click();
  await driver.findElement(By.css("input[aria-label='Account list file']")).sendKeys(accountListPath);
  await driver.wait(until.elementLocated(By.xpath("//*[@role='status'][contains(.,'2 account rows loaded')]")), 15_000);
  await driver.wait(until.elementLocated(By.xpath("//tr[.//td[contains(.,'already exists or appears earlier')]]")), 5_000);
  await driver.findElement(By.xpath("//button[normalize-space()='Create selected accounts']")).click();
  await driver.wait(until.elementLocated(By.xpath("//*[@role='status'][contains(.,'1 account imported')]")), 15_000);
  await driver.wait(until.elementLocated(By.xpath(`//main//*[normalize-space()='${importedAccount}']`)), 15_000);
  await unlink(accountListPath).catch(() => {});
  await createExpenseCategory(foodCategory, correctedImportDescription);
  await createExpenseCategory(travelCategory);

  await writeTemporaryFile(budgetPlanPath, `Category,Planned Amount,Type\n${foodCategory},25.00,expense\n`);
  await navigateTo("Budgeting");
  await driver.wait(until.elementLocated(By.xpath("//h1[contains(normalize-space(), 'Monthly Budget & Envelope Allocation')]")), 15_000);
  await driver.findElement(By.css("input[aria-label='Budget plan file']")).sendKeys(budgetPlanPath);
  await driver.wait(until.elementLocated(By.xpath("//*[@role='status'][contains(.,'plan items loaded for review')]")), 15_000);
  await new Select(await driver.findElement(By.css("select[aria-label='Category 1']"))).selectByVisibleText(foodCategory);
  await driver.findElement(By.xpath("//button[normalize-space()='Save template']")).click();
  await driver.wait(until.elementLocated(By.xpath("//*[@role='status'][contains(.,'Budget template saved')]")), 15_000);
  await unlink(budgetPlanPath).catch(() => {});

  await navigateTo("Transactions");
  await openTransactionEntry();
  await new Select(await driver.findElement(By.css("#transaction-entry select"))).selectByValue("income");
  const checkingAccountOption = By.xpath(`//section[@id='transaction-entry']//select/option[normalize-space()='${checking} (KES)']`);
  await driver.wait(until.elementLocated(checkingAccountOption), 15_000);
  await new Select(await driver.findElement(By.xpath("//section[@id='transaction-entry']//select[.//option[contains(.,' (KES)')]]"))).selectByVisibleText(`${checking} (KES)`);
  await driver.findElement(By.css("#transaction-entry input[aria-label='Amount']")).sendKeys("125.00");
  await driver.findElement(By.xpath("//section[@id='transaction-entry']//label[normalize-space()='Description']/input")).sendKeys(incomeDescription);
  await driver.findElement(By.xpath("//section[@id='transaction-entry']//button[normalize-space()='Save transaction']")).click();
  await driver.wait(until.elementLocated(By.xpath(`//tbody/tr[.//td[normalize-space()='${incomeDescription}']]`)), 15_000);

  await new Select(await driver.findElement(By.css("#transaction-entry select"))).selectByValue("transfer");
  await new Select(await driver.findElement(By.css("#transaction-entry select[aria-label='From account']"))).selectByVisibleText(`${checking} (KES)`);
  await new Select(await driver.findElement(By.css("#transaction-entry select[aria-label='To account']"))).selectByVisibleText(`${savings} (KES)`);
  await driver.findElement(By.css("input[aria-label='Transfer amount']")).sendKeys("50.00");
  await driver.findElement(By.css("input[aria-label='Transfer fee']")).sendKeys("2.00");
  await driver.findElement(By.xpath("//section[@id='transaction-entry']//button[normalize-space()='Save transfer']")).click();
  await driver.wait(until.elementLocated(By.xpath("//*[@role='status'][contains(.,'Transfer saved')]")), 15_000);
  await driver.wait(until.elementLocated(By.xpath("//tbody/tr[.//td[normalize-space()='Transfer fee'] and .//td[normalize-space()='expense']]")), 15_000);

  await navigateTo("Transactions");
  const expenseDescription = `E2E lunch ${suffix}`;
  const editedExpenseDescription = `E2E lunch edited ${suffix}`;
  await new Select(await driver.findElement(By.css("#transaction-entry select"))).selectByValue("expense");
  await driver.wait(until.elementLocated(checkingAccountOption), 15_000);
  await new Select(await driver.findElement(By.xpath("//section[@id='transaction-entry']//select[.//option[contains(.,' (KES)')]]"))).selectByVisibleText(`${checking} (KES)`);
  await driver.findElement(By.css("#transaction-entry input[aria-label='Amount']")).sendKeys("10.00");
  await driver.findElement(By.xpath("//section[@id='transaction-entry']//label[normalize-space()='Description']/input")).sendKeys(expenseDescription);
  await driver.findElement(By.xpath("//section[@id='transaction-entry']//button[normalize-space()='Save transaction']")).click();
  await driver.wait(until.elementLocated(By.xpath(`//tbody/tr[.//td[normalize-space()='${expenseDescription}']]`)), 15_000);

  let expenseRow = await driver.findElement(By.xpath(`//tbody/tr[.//td[normalize-space()='${expenseDescription}']]`));
  await expenseRow.findElement(By.xpath(".//button[normalize-space()='Edit']")).click();
  const editForm = await driver.findElement(By.css("#transaction-entry form"));
  const editAmount = editForm.findElement(By.css("input[placeholder='0.00']"));
  await editAmount.clear();
  await editAmount.sendKeys("12.00");
  const editDescription = editForm.findElement(By.xpath(".//label[normalize-space()='Description']/input"));
  await editDescription.clear();
  await editDescription.sendKeys(editedExpenseDescription);
  await editForm.findElement(By.xpath(".//button[normalize-space()='Update transaction']")).click();
  await driver.wait(until.elementLocated(By.xpath(`//tbody/tr[.//td[normalize-space()='${editedExpenseDescription}']]`)), 15_000);

  expenseRow = await driver.findElement(By.xpath(`//tbody/tr[.//td[normalize-space()='${editedExpenseDescription}']]`));
  await expenseRow.findElement(By.xpath(".//button[normalize-space()='History']")).click();
  const auditHistory = await driver.wait(until.elementLocated(By.xpath("//aside[.//h3[normalize-space()='Audit history']]")), 15_000);
  assert.match(await auditHistory.getText(), new RegExp(editedExpenseDescription));
  await auditHistory.findElement(By.xpath(".//button[normalize-space()='Close']")).click();

  const refundDescription = `E2E refund ${suffix}`;
  const entryForm = await driver.findElement(By.css("#transaction-entry form"));
  const entrySelects = await entryForm.findElements(By.css("select"));
  await new Select(entrySelects[0]).selectByValue("refund");
  await entryForm.findElement(By.css("input[placeholder='0.00']")).sendKeys("2.00");
  await entryForm.findElement(By.xpath(".//label[normalize-space()='Description']/input")).sendKeys(refundDescription);
  const refundOption = await driver.wait(until.elementLocated(By.xpath(`//select[.//option[contains(.,'${editedExpenseDescription}')]]/option[contains(.,'${editedExpenseDescription}')]`)), 15_000);
  await new Select(await refundOption.findElement(By.xpath(".."))).selectByValue(await refundOption.getAttribute("value"));
  await entryForm.findElement(By.xpath(".//button[normalize-space()='Save transaction']")).click();
  await driver.wait(until.elementLocated(By.xpath(`//tbody/tr[.//td[normalize-space()='${refundDescription}'] and .//td[normalize-space()='refund']]`)), 15_000);
  expenseRow = await driver.findElement(By.xpath(`//tbody/tr[.//td[normalize-space()='${editedExpenseDescription}']]`));
  await expenseRow.findElement(By.xpath(".//button[normalize-space()='History']")).click();
  const refundAuditHistory = await driver.wait(until.elementLocated(By.xpath("//aside[.//h3[normalize-space()='Audit history']]")), 15_000);
  assert.match(await refundAuditHistory.getText(), /refund received/i);
  assert.match(await refundAuditHistory.getText(), new RegExp(refundDescription));
  await refundAuditHistory.findElement(By.xpath(".//button[normalize-space()='Close']")).click();

  const refundRow = await driver.findElement(By.xpath(`//tbody/tr[.//td[normalize-space()='${refundDescription}'] and .//td[normalize-space()='refund']]`));
  await refundRow.findElement(By.xpath(".//button[normalize-space()='Reverse']")).click();
  await driver.wait(until.elementLocated(By.xpath("//*[@role='status'][contains(.,'Reversal created')]")), 15_000);

  expenseRow = await driver.findElement(By.xpath(`//tbody/tr[.//td[normalize-space()='${editedExpenseDescription}']]`));
  await expenseRow.findElement(By.xpath(".//button[normalize-space()='Void']")).click();
  await driver.wait(until.alertIsPresent(), 5_000);
  await driver.switchTo().alert().sendKeys("E2E void regression");
  await driver.switchTo().alert().accept();
  await driver.wait(async () => {
    const currentRow = await driver.findElement(By.xpath(`//tbody/tr[.//td[normalize-space()='${editedExpenseDescription}']]`));
    return (await currentRow.findElements(By.xpath(".//td[normalize-space()='voided']"))).length > 0;
  }, 15_000);

  const transferFeeRow = await driver.findElement(By.xpath("//tbody/tr[.//td[normalize-space()='Transfer fee'] and .//td[normalize-space()='expense']]"));
  await transferFeeRow.findElement(By.xpath(".//button[normalize-space()='Reverse']")).click();
  await driver.wait(until.elementLocated(By.xpath("//*[@role='status'][contains(.,'Reversal created')]")), 15_000);

  await writeTemporaryFile(statementPath, `Date,Paid Out,Memo\n2026-11-01,8.00,${importDescription}\n`);
  await navigateTo("Imports");
  await driver.wait(until.elementLocated(By.xpath("//h1[normalize-space()='Financial Data Import']")), 15_000);
  const importFormLocator = By.xpath("//input[@aria-label='Statement file']/ancestor::form");
  await driver.wait(until.elementLocated(importFormLocator), 15_000);
  const importForm = await driver.findElement(importFormLocator);
  await new Select(await importForm.findElement(By.css("select"))).selectByVisibleText(checking);
  await selectStatementFile(statementPath);
  await driver.wait(async () => (await driver.findElement(importFormLocator).findElements(By.css("select"))).length >= 5, 15_000);
  await driver.findElement(By.xpath("//form//button[normalize-space()='Create import workspace']")).click();
  await driver.wait(until.elementLocated(By.xpath("//*[@role='status'][contains(.,'Created workspace with 1 staged rows')]")), 15_000);

  await selectStatementFile(scannedPdfPath);
  const scannedPdfSubmit = await driver.wait(until.elementLocated(By.xpath("//form//button[normalize-space()='Create import workspace']")), 15_000);
  await driver.wait(until.elementIsEnabled(scannedPdfSubmit), 15_000);
  await scannedPdfSubmit.click();
  await driver.wait(until.elementLocated(By.xpath("//*[@role='status'][contains(.,'local OCR processed 1 scanned page')]")), 60_000).catch(async (error) => {
    throw new Error(`${error.message}; import screen: ${await driver.findElement(By.css("main")).getText()}`);
  });
  const scannedPdfBatch = await driver.wait(until.elementLocated(By.xpath("//li[.//span[normalize-space()='scanned-statement.pdf']]")), 15_000);
  await scannedPdfBatch.findElement(By.xpath(".//button[normalize-space()='Records']")).click();
  await openReviewRows();
  await driver.wait(until.elementLocated(By.xpath("//tbody/tr[contains(.,'MARKET') and .//td[normalize-space()='Unclear direction']]")), 15_000);

  await selectStatementFile(protectedPdfPath);
  const importSubmitButton = await driver.wait(until.elementLocated(By.xpath("//form//button[normalize-space()='Create import workspace']")), 15_000);
  await driver.wait(async () => importSubmitButton.isEnabled(), 15_000);
  await importSubmitButton.click();
  await driver.wait(until.elementLocated(By.css("input[aria-label='PDF password']")), 15_000);
  const pdfPassword = driver.findElement(By.css("input[aria-label='PDF password']"));
  await pdfPassword.sendKeys("incorrect");
  await driver.findElement(By.xpath("//form//button[normalize-space()='Unlock PDF and continue']")).click();
  await driver.wait(until.elementLocated(By.xpath("//*[@role='alert'][contains(.,'password is incorrect')]")), 15_000);
  const passwordRetry = driver.findElement(By.css("input[aria-label='PDF password']"));
  await passwordRetry.clear();
  await passwordRetry.sendKeys("ledger-secret");
  await driver.findElement(By.xpath("//form//button[normalize-space()='Unlock PDF and continue']")).click();
  await driver.wait(until.elementLocated(By.xpath("//*[@role='status'][contains(.,'Created workspace with 1 PDF text lines')]")), 20_000).catch(async (error) => {
    throw new Error(`${error.message}; import screen: ${await driver.findElement(By.css("main")).getText()}`);
  });
  const protectedPdfBatch = await driver.wait(until.elementLocated(By.xpath("//li[.//span[normalize-space()='protected-statement.pdf']]")), 15_000);
  await protectedPdfBatch.findElement(By.xpath(".//button[normalize-space()='Records']")).click();
  await openReviewRows();
  await driver.wait(until.elementLocated(By.xpath("//tbody/tr[.//td[contains(.,'Market purchase')]]")), 15_000);

  const batchLocator = By.xpath(`//li[.//span[normalize-space()='etracker-${suffix}.csv']]`);
  let batchItem = await driver.wait(until.elementLocated(batchLocator), 15_000);
  await batchItem.findElement(By.xpath(".//button[normalize-space()='Records']")).click();
  await openReviewRows();
  let importedRow = await driver.wait(until.elementLocated(By.xpath(`//tbody/tr[.//td[normalize-space()='${importDescription}']]`)), 15_000);
  assert.equal((await importedRow.findElements(By.xpath(`.//td[normalize-space()='${foodCategory}']`))).length, 0);
  await importedRow.findElement(By.xpath(".//button[normalize-space()='Correct']")).click();
  const correctionForm = await driver.wait(until.elementLocated(By.xpath("//form[.//h3[starts-with(normalize-space(), 'Correct row')]]")), 5_000);
  const correctionDescription = correctionForm.findElement(By.xpath(".//label[normalize-space()='Description']/input"));
  await correctionDescription.clear();
  await correctionDescription.sendKeys(correctedImportDescription);
  await correctionForm.findElement(By.xpath(".//button[normalize-space()='Save correction']")).click();
  await driver.wait(until.elementLocated(By.xpath("//*[@role='status'][contains(.,'Staged record corrected')]")), 15_000);
  importedRow = await driver.wait(until.elementLocated(By.xpath(`//tbody/tr[.//td[normalize-space()='${correctedImportDescription}']]`)), 15_000);
  assert.equal((await importedRow.findElements(By.xpath(`.//td[normalize-space()='${foodCategory}']`))).length, 1);
  batchItem = await driver.findElement(batchLocator);
  const importButton = await batchItem.findElement(By.xpath(".//button[normalize-space()='Import 1 transaction']"));
  await clickCentered(importButton);
  const importConfirmation = await driver.wait(until.elementLocated(By.xpath("//div[@role='alertdialog']//button[normalize-space()='Import transactions']")), 15_000);
  await clickCentered(importConfirmation);
  await driver.wait(until.elementLocated(By.xpath("//*[@role='status'][contains(.,'Imported 1 transaction')]")), 15_000);
  await unlink(statementPath).catch(() => {});

  const revisedStatementPath = join(tmpdir(), `etracker-revised-${suffix}.csv`);
  await writeTemporaryFile(revisedStatementPath, `Date,Paid Out,Memo\n2026-11-01,9.00,${correctedImportDescription}\n`);
  const revisionOption = await driver.wait(until.elementLocated(By.xpath(`//main//option[contains(.,'etracker-${suffix}.csv')]`)), 15_000);
  await new Select(await revisionOption.findElement(By.xpath(".."))).selectByValue(await revisionOption.getAttribute("value"));
  await selectStatementFile(revisedStatementPath);
  await driver.wait(async () => (await driver.findElement(importFormLocator).findElements(By.css("select"))).length >= 6, 15_000);
  await driver.findElement(By.xpath("//form//button[normalize-space()='Create import workspace']")).click();
  await driver.wait(until.elementLocated(By.xpath("//*[@role='status'][contains(.,'Created workspace with 1 staged rows')]")), 15_000);
  const revisedBatchItem = await driver.wait(until.elementLocated(By.xpath(`//li[.//span[normalize-space()='etracker-revised-${suffix}.csv']]`)), 15_000);
  await revisedBatchItem.findElement(By.xpath(".//button[normalize-space()='Records']")).click();
  await openReviewRows();
  await driver.wait(until.elementLocated(By.xpath("//h3[normalize-space()='Revised statement comparison']")), 15_000);
  await driver.wait(until.elementLocated(By.xpath("//td[normalize-space()='modified']")), 15_000);
  const revisedDecision = await driver.findElement(By.css("select[aria-label^='Review change']"));
  await new Select(revisedDecision).selectByValue("use_revised");
  await driver.wait(until.elementLocated(By.xpath("//*[@role='status'][contains(.,'Statement change decision saved')]")), 15_000);
  const currentRevisedBatch = await driver.findElement(By.xpath(`//li[.//span[normalize-space()='etracker-revised-${suffix}.csv']]`));
  await clickCentered(await currentRevisedBatch.findElement(By.xpath(".//button[normalize-space()='Apply revised statement']")));
  const revisionConfirmation = await driver.wait(until.elementLocated(By.xpath("//div[@role='alertdialog']//button[normalize-space()='Apply revised statement']")), 15_000);
  await clickCentered(revisionConfirmation);
  await driver.wait(until.elementLocated(By.xpath("//*[@role='status'][contains(.,'Finalized')]")), 15_000);
  await unlink(revisedStatementPath).catch(() => {});

  const invalidStatementPath = join(tmpdir(), `etracker-invalid-${suffix}.csv`);
  await writeTemporaryFile(invalidStatementPath, `Date,Paid Out,Memo\n2026-02-31,9.00,E2E invalid row ${suffix}\n`);
  await new Select(await driver.findElement(By.xpath("//label[contains(.,'Compare with a previous statement')]/select"))).selectByValue("");
  await selectStatementFile(invalidStatementPath);
  await driver.wait(async () => (await driver.findElement(importFormLocator).findElements(By.css("select"))).length >= 5, 15_000);
  await driver.findElement(By.xpath("//form//button[normalize-space()='Create import workspace']")).click();
  await driver.wait(until.elementLocated(By.xpath("//*[@role='status'][contains(.,'Created workspace with 1 staged rows')]")), 15_000);
  const invalidBatchLocator = By.xpath(`//li[.//span[normalize-space()='etracker-invalid-${suffix}.csv']]`);
  let invalidBatchItem = await driver.wait(until.elementLocated(invalidBatchLocator), 15_000);
  await invalidBatchItem.findElement(By.xpath(".//button[normalize-space()='Records']")).click();
  await openReviewRows();
  await driver.wait(until.elementLocated(By.xpath("//tbody/tr[.//td[contains(.,'Needs correction — excluded')]]")), 15_000);
  assert.equal((await invalidBatchItem.findElements(By.xpath(".//button[normalize-space()='Import 0 transactions' and @disabled]"))).length, 1);
  await clickCentered(await invalidBatchItem.findElement(By.xpath(".//button[normalize-space()='Discard']")));
  await driver.wait(until.elementLocated(By.xpath(`//li[.//span[normalize-space()='etracker-invalid-${suffix}.csv']]//span[contains(normalize-space(), 'Status: discarded')]`)), 15_000);
  invalidBatchItem = await driver.findElement(invalidBatchLocator);
  assert.equal((await invalidBatchItem.findElements(By.xpath(".//button[normalize-space()='Discard']"))).length, 0);
  assert.equal((await invalidBatchItem.findElements(By.xpath(".//button[normalize-space()='Download source']"))).length, 1);
  await invalidBatchItem.findElement(By.xpath(".//button[normalize-space()='Records']")).click();
  await driver.wait(until.elementLocated(By.xpath("//*[contains(.,'was discarded and is read-only')]")), 10_000);
  await openReviewRows();
  const discardedRow = await driver.findElement(By.xpath("//tbody/tr[.//td[contains(.,'Needs correction — excluded')]]"));
  assert.equal((await discardedRow.findElements(By.xpath(".//button[normalize-space()='Correct']"))).length, 0);
  await unlink(invalidStatementPath).catch(() => {});

  await navigateTo("Dashboard");
  await driver.wait(until.elementLocated(By.xpath("//h1[normalize-space()='Financial dashboard']")), 15_000);
  const accountsPanel = "//section[.//h2[normalize-space()='Account liquidity']]";
  const checkingCard = await driver.wait(async () => {
    const matches = await driver.findElements(By.xpath(`${accountsPanel}//button[contains(.,'${checking}')]`));
    return matches[0] ?? false;
  }, 15_000).catch(async () => { throw new Error(`Dashboard account list did not contain ${checking}. Visible text: ${await driver.findElement(By.css("main")).getText()}`); });
  const savingsCard = await driver.findElement(By.xpath(`${accountsPanel}//button[contains(.,'${savings}')]`));
  assert.match(await checkingCard.getText(), /66[.,]00/);
  assert.match(await savingsCard.getText(), /50[.,]00/);

  await navigateTo("Settings");
  await driver.wait(until.elementLocated(By.xpath("//h1[normalize-space()='Application settings']")), 15_000);
  const darkTheme = await driver.findElement(By.xpath("//div[@role='group' and @aria-label='Color theme']//button[.//strong[normalize-space()='Dark Vault']]"));
  await clickCentered(darkTheme);
  await clickCentered(await driver.findElement(By.xpath("//button[normalize-space()='Save changes']")));
  await driver.wait(until.elementLocated(By.xpath("//*[@role='status'][contains(.,'Preferences saved')]")), 15_000);
  assert.equal(
    await driver.executeScript("return getComputedStyle(document.querySelector('.app-shell')).backgroundColor"),
    "rgb(15, 17, 21)",
  );
  const lightTheme = await driver.findElement(By.xpath("//div[@role='group' and @aria-label='Color theme']//button[.//strong[normalize-space()='Light Ledger']]"));
  await clickCentered(lightTheme);
  await clickCentered(await driver.findElement(By.xpath("//button[normalize-space()='Save changes']")));
  await driver.wait(until.elementLocated(By.xpath("//*[@role='status'][contains(.,'Preferences saved')]")), 15_000);

  await driver.executeScript(`
    window.__etrackerE2eBackup = null;
    URL.createObjectURL = (blob) => { window.__etrackerE2eBackup = blob; return "blob:e2e-backup"; };
    HTMLAnchorElement.prototype.click = function () {};
  `);
  const backupPassphrase = "E2E backup passphrase 2026";
  await driver.findElement(By.css("input[aria-label='Backup passphrase']")).sendKeys(backupPassphrase);
  await driver.findElement(By.css("input[aria-label='Confirm backup passphrase']")).sendKeys(backupPassphrase);
  await driver.findElement(By.xpath("//button[normalize-space()='Download encrypted backup']")).click();
  await driver.wait(until.elementLocated(By.xpath("//*[@role='status'][contains(.,'Encrypted backup created')]")), 60_000);
  const backupBytes = await driver.executeAsyncScript(`
    const done = arguments[arguments.length - 1];
    if (!window.__etrackerE2eBackup) { done(null); return; }
    window.__etrackerE2eBackup.arrayBuffer()
      .then((buffer) => done(Array.from(new Uint8Array(buffer))))
      .catch(() => done(null));
  `);
  assert.ok(Array.isArray(backupBytes));
  assert.equal(String.fromCharCode(...backupBytes.slice(0, 8)), "ETRBKUP1");
  const backupPath = join(tmpdir(), `etracker-backup-${suffix}.etracker-backup`);
  temporaryFiles.add(backupPath);
  await writeFile(backupPath, Uint8Array.from(backupBytes));
  await driver.findElement(By.css("input[aria-label='Encrypted backup file']")).sendKeys(backupPath);
  await driver.findElement(By.css("input[aria-label='Restore passphrase']")).sendKeys("incorrect e2e passphrase");
  await driver.findElement(By.css("input[aria-label='Restore confirmation']")).sendKeys("RESTORE");
  const firstReplaceButton = driver.findElement(By.xpath("//button[normalize-space()='Replace current data']"));
  await driver.wait(until.elementIsEnabled(firstReplaceButton), 5_000);
  await firstReplaceButton.click();
  await driver.wait(until.elementLocated(By.css("[role='alert']")), 60_000);
  assert.match(await driver.findElement(By.css("[role='alert']")).getText(), /Restore failed/);
  const restorePassphrase = driver.findElement(By.css("input[aria-label='Restore passphrase']"));
  await restorePassphrase.clear();
  await restorePassphrase.sendKeys(backupPassphrase);
  const replaceDataButton = driver.findElement(By.xpath("//button[normalize-space()='Replace current data']"));
  await driver.wait(until.elementIsEnabled(replaceDataButton), 5_000);
  await replaceDataButton.click();
  const restoreOutcome = await driver.wait(async () => {
    const reload = await driver.findElements(By.xpath("//button[normalize-space()='Reload ETracker']"));
    if (reload[0]) return { kind: "success", message: await driver.findElement(By.css("main")).getText() };
    const errors = await driver.findElements(By.css("[role='alert']"));
    for (const error of errors) {
      const message = await error.getText();
      if (message.includes("Restore failed")) return { kind: "failure", message };
    }
    return false;
  }, 60_000).catch(async (error) => {
    const visiblePage = await driver.findElement(By.css("main")).getText();
    throw new Error(`${error.message}; settings screen: ${visiblePage}`);
  });
  assert.equal(restoreOutcome.kind, "success", restoreOutcome.message);
  assert.equal(await driver.findElements(By.xpath("//button[normalize-space()='Reload ETracker']")).then((items) => items.length > 0), true);
  await unlink(backupPath).catch(() => {});
});
