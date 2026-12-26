import { useEffect, useState, type FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { writeFile } from "@tauri-apps/plugin-fs";
import { LoaderCircle } from "lucide-react";
import { confirmAction } from "../../shared/confirmAction";
import { StatusChip } from "../../shared/ui/StatusChip";
import { listActiveAccounts } from "../accounts/api/accounts";
import { listActiveCategories } from "../transactions/api/transactions";
import type { Account } from "../accounts/types";
import type { Category } from "../transactions/types";

const MAX_SOURCE_FILE_BYTES = 25 * 1024 * 1024;
type SpreadsheetKind = "statement" | "budget-plan" | "account-list" | "unrecognized";
function classifySpreadsheet(headers: string[]): SpreadsheetKind {
  const normalized = headers.map((header) => header.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim());
  const hasDate = normalized.some((header) => /(^| )(transaction |posting |value )?date( |$)|timestamp/.test(header));
  const hasAmount = normalized.some((header) => /amount|debit|credit|withdrawal|deposit|paid out|paid in/.test(header));
  const hasPlanningField = normalized.some((header) => /(^| )(planned|budgeted|target|allocation|allocated)( |$)|^budget( amount| plan)?$|^planning amount$/.test(header));
  const hasCategoryField = normalized.some((header) => /category|budget item|plan item/.test(header));
  if (hasPlanningField && hasCategoryField) return "budget-plan";
  const hasAccountIdentity = normalized.some((header) => /account (name|type)|opening balance|current balance/.test(header));
  const hasBalanceColumn = normalized.some((header) => /opening balance|current balance/.test(header));
  if (hasAccountIdentity && (!hasAmount || hasBalanceColumn)) return "account-list";
  if (hasDate && hasAmount) return "statement";
  return "unrecognized";
}
function looksLikeDate(value: string): boolean {
  const trimmed = value.trim();
  return /^(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{2,4})(?:[T\s].*)?$/.test(trimmed);
}
function looksLikeMoney(value: string): boolean {
  const normalized = value.trim().replace(/^(?:KES|KSHS?|USD|EUR|GBP)\s*/i, "").replace(/\s*(?:CR|DR)$/i, "").replace(/[\s,]/g, "");
  return /^-?\(?\d+(?:\.\d{1,2})?\)?$/.test(normalized);
}
function isIncomingHeader(header: string): boolean {
  return /\b(paid in|deposits?|credits?|money in|money received|incoming|income)\b/i.test(header);
}
function isOutgoingHeader(header: string): boolean {
  return /\b(paid out|withdrawn|withdrawals?|debits?|money out|outgoing|expense)\b/i.test(header);
}
function normalizeCategoryMatchText(value: string): string {
  return value.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
}
function categoryMatchScore(description: string, term: string): [number, number] | null {
  if (!term) return null;
  const compactTerm = term.replace(/\s/g, "");
  const termLength = Array.from(compactTerm).length;
  if (` ${description} `.includes(` ${term} `)) return [termLength, 1];
  const words = description.split(/\s+/).filter(Boolean);
  for (let start = 0; start < words.length; start += 1) {
    let compactMatch = "";
    for (let end = start; end < words.length; end += 1) {
      compactMatch += words[end];
      const length = Array.from(compactMatch).length;
      if (length === termLength && compactMatch === compactTerm) return [termLength, 0];
      if (length >= termLength) break;
    }
  }
  return null;
}
function positiveAmountType(header: string): "income" | "expense" {
  return isOutgoingHeader(header) ? "expense" : "income";
}
function containsTransactionRows(
  rows: string[][],
  dateColumn: string,
  amountColumn: string,
  incomingColumn = "",
  outgoingColumn = "",
): boolean {
  const headers = rows[0] ?? [];
  const dateIndex = headers.indexOf(dateColumn);
  const amountIndices = [amountColumn, incomingColumn, outgoingColumn]
    .filter(Boolean)
    .map((column) => headers.indexOf(column));
  if (dateIndex < 0 || amountIndices.length === 0 || amountIndices.some((index) => index < 0 || index === dateIndex)) return false;
  return rows.slice(1, 101).some((row) => looksLikeDate(row[dateIndex] ?? "")
    && amountIndices.some((index) => looksLikeMoney(row[index] ?? "")));
}
function classifyPdfPages(pages: string[]): SpreadsheetKind {
  const text = pages.join("\n");
  if (/\b(budget plan|budget planner|monthly budget|budget worksheet|spending plan)\b/i.test(text)) return "budget-plan";
  if (/\b(account list|account directory|account register)\b/i.test(text)) return "account-list";
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const datePattern = /(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{2,4})/;
  const amountPattern = /(?:KES|KSHS?|USD)\s*\d+|\b\d[\d,]*\.\d{2}\b/i;
  const dateMoneyRows = lines.filter((line) => datePattern.test(line) && amountPattern.test(line)).length;
  const hasDateEvidence = lines.some((line) => datePattern.test(line));
  const hasAmountEvidence = lines.some((line) => amountPattern.test(line));
  const statementCue = /\b(statement|transaction history|transaction details|account activity|opening balance|closing balance|debit|credit|withdrawal|deposit|m[- ]?pesa|mobile money|bank)\b/i.test(text);
  return (statementCue && hasDateEvidence && hasAmountEvidence) || dateMoneyRows >= 2 ? "statement" : "unrecognized";
}
function supportedFileFormat(fileName: string): "csv" | "xls" | "xlsx" | "pdf" | null {
  const ext = fileName.split(".").pop()?.toLowerCase();
  return ext === "csv" || ext === "xls" || ext === "xlsx" || ext === "pdf" ? ext : null;
}
function hasExpectedContainer(fileName: string, bytes: number[]): boolean {
  const extension = supportedFileFormat(fileName);
  if (extension === "pdf") return new TextDecoder().decode(new Uint8Array(bytes.slice(0, 1024))).includes("%PDF-");
  if (extension === "xlsx" || extension === "xls") {
    const zip = bytes[0] === 0x50 && bytes[1] === 0x4b;
    const legacyExcel = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].every((byte, index) => bytes[index] === byte);
    return zip || legacyExcel;
  }
  return extension === "csv";
}
function detectHeader(headers: string[], pattern: RegExp, fallback = 0): string {
  return headers.find((header) => pattern.test(header.toLowerCase())) ?? headers[fallback] ?? "";
}

type Batch = { id:string; account_id:string; source_file_name:string; source_format:string; status:string; reconciliation_status:string; created_at:string; revision_of_batch_id:string|null };
type RevisionChange = { id:string; change_type:string; resolution:string|null; original_record_id:string|null; original_date:string|null; original_source_row_reference:string|null; original_amount_minor:number|null; original_type:string|null; original_description:string|null; revised_record_id:string|null; revised_date:string|null; revised_source_row_reference:string|null; revised_amount_minor:number|null; revised_type:string|null; revised_description:string|null; manual_conflict:boolean };
type StagedRecord = { id:string; source_row_reference:string; original_date:string|null; normalized_date:string|null; original_description:string|null; normalized_description:string|null; original_amount:string|null; normalized_amount_minor:number|null; transaction_type:string|null; validation_status:string; duplicate_status:string; review_status:string; matched_transfer:boolean; allocations:{category_id:string;amount_minor:number}[] };
const isEligibleImportRecord=(row:StagedRecord)=>row.validation_status==="valid"&&Boolean(row.transaction_type)&&["unmatched","confirmed_new"].includes(row.duplicate_status)&&row.review_status!=="skipped";
type ImportLog = { id:string; timestamp:string; stage:string; severity:string; message:string; record_id:string|null; corrective_action:string|null };
type ImportReconciliation = { opening_balance_minor:number|null; closing_balance_minor:number|null; expected_closing_balance_minor:number|null; difference_minor:number|null; outcome:"reconciled"|"discrepancy"|"unavailable"; explanation:string };
type ImportCategoryRule = { category_id:string; category_name:string; category_type:"income"|"expense"; match_text:string };
type ImportTransferCandidate = { expense_record_id:string; income_record_id:string; from_account_id:string; from_account_name:string; to_account_id:string; to_account_name:string; expense_date:string; income_date:string; expense_description:string; income_description:string; amount_minor:number; currency_code:string };
type PendingFinalization = { batchId:string; isRevision:boolean; ready:number; possibleDuplicates:number; needsReview:number; skipped:number };
const isAlreadyImportedRecord=(row:StagedRecord)=>row.validation_status==="valid"&&Boolean(row.transaction_type)&&row.duplicate_status==="high_confidence";
const isEntirelyPreviouslyImported=(rows:StagedRecord[])=>rows.length>0&&rows.every(isAlreadyImportedRecord);
function parseBalanceMinor(value:string):number|null|undefined{
  const text=value.trim();
  if(!text)return null;
  const match=text.match(/^(-?)((?:\d+|\d{1,3}(?:,\d{3})+))(?:\.(\d{1,2}))?$/);
  if(!match)return undefined;
  const amount=Number(match[2].replace(/,/g,""))*100+Number((match[3]??"").padEnd(2,"0"));
  if(!Number.isSafeInteger(amount))return undefined;
  return match[1]? -amount:amount;
}
function formatMinor(minor:number|null,currency:string):string{
  if(minor===null)return "—";
  return `${currency} ${(minor/100).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})}`;
}
export default function ImportsPage({ navigate, initialBatchId, onInitialBatchOpened }: { navigate?: (page: string) => void; initialBatchId?: string; onInitialBatchOpened?: () => void } = {}) {
  const [accounts,setAccounts]=useState<Account[]>([]); const [batches,setBatches]=useState<Batch[]>([]);
  const [accountId,setAccountId]=useState(""); const [file,setFile]=useState<File|null>(null); const [contents,setContents]=useState("");
  const [isFileLoading,setIsFileLoading]=useState(false);
  const [fileOperation,setFileOperation]=useState("");
  const [pdfProgress,setPdfProgress]=useState("");
  const [spreadsheetKind,setSpreadsheetKind]=useState<SpreadsheetKind>("unrecognized");
  const [pendingPdfBatchId,setPendingPdfBatchId]=useState(""); const [pdfPassword,setPdfPassword]=useState(""); const [needsPdfPassword,setNeedsPdfPassword]=useState(false);
  const [revisionBase,setRevisionBase]=useState(""); const [revisionChanges,setRevisionChanges]=useState<RevisionChange[]>([]);
  const [sourceBytes,setSourceBytes]=useState<number[]>([]); const [xlsxBytes,setXlsxBytes]=useState<number[]>([]); const [sheetNames,setSheetNames]=useState<string[]>([]); const [sheetName,setSheetName]=useState(""); const [headerRow,setHeaderRow]=useState("1");
  const [headers,setHeaders]=useState<string[]>([]); const [dateColumn,setDateColumn]=useState(""); const [amountColumn,setAmountColumn]=useState(""); const [descriptionColumn,setDescriptionColumn]=useState("");
  const [incomingColumn,setIncomingColumn]=useState(""); const [outgoingColumn,setOutgoingColumn]=useState(""); const [dateFormat,setDateFormat]=useState("iso_date"); const [error,setError]=useState(""); const [message,setMessage]=useState("");
  const [selectedBatch,setSelectedBatch]=useState(""); const [records,setRecords]=useState<StagedRecord[]>([]); const [selectedRecord,setSelectedRecord]=useState<StagedRecord|null>(null);
  const [reconciliation,setReconciliation]=useState<ImportReconciliation|null>(null); const [openingBalance,setOpeningBalance]=useState(""); const [closingBalance,setClosingBalance]=useState(""); const [isReconciling,setIsReconciling]=useState(false);
  const [pendingFinalization,setPendingFinalization]=useState<PendingFinalization|null>(null); const [isFinalizing,setIsFinalizing]=useState(false);
  const [transferCandidates,setTransferCandidates]=useState<ImportTransferCandidate[]>([]); const [isLoadingTransfers,setIsLoadingTransfers]=useState(false); const [confirmingTransferKey,setConfirmingTransferKey]=useState<string|null>(null);
  const [logs,setLogs]=useState<ImportLog[]>([]); const [workspaceTab,setWorkspaceTab]=useState<"records"|"logs"|"categories">("records");
  const [categories,setCategories]=useState<Category[]>([]); const [categoryRules,setCategoryRules]=useState<ImportCategoryRule[]>([]);
  const [newCategoryOpen,setNewCategoryOpen]=useState(false);
  const [newCategoryName,setNewCategoryName]=useState(""); const [newCategoryType,setNewCategoryType]=useState<"income"|"expense"|"emergency">("expense"); const [newCategoryPhrases,setNewCategoryPhrases]=useState(""); const [newCategoryBusy,setNewCategoryBusy]=useState(false); const [newCategoryError,setNewCategoryError]=useState(""); const [newCategoryMessage,setNewCategoryMessage]=useState("");
  const [correctDate,setCorrectDate]=useState(""); const [correctAmount,setCorrectAmount]=useState(""); const [correctType,setCorrectType]=useState("expense"); const [correctDescription,setCorrectDescription]=useState("");
  useEffect(()=>{
    if(selectedRecord)document.getElementById("import-record-editor")?.scrollIntoView?.({block:"center"});
  },[selectedRecord]);
  async function refresh(){setBatches(await invoke<Batch[]>("list_import_batches"));}
  async function refreshTransferCandidates(){
    setIsLoadingTransfers(true);
    try{setTransferCandidates(await invoke<ImportTransferCandidate[]>("list_import_transfer_candidates"));}
    catch{setError("Potential transfer matches could not be loaded.");}
    finally{setIsLoadingTransfers(false);}
  }
  function applySpreadsheetHeaders(columns: string[]) {
    setHeaders(columns);
    setSpreadsheetKind(classifySpreadsheet(columns));
    setDateColumn(detectHeader(columns, /date|timestamp/i));
    const detectedIncoming = columns.find(isIncomingHeader) ?? "";
    const detectedOutgoing = columns.find(isOutgoingHeader) ?? "";
    setIncomingColumn(detectedIncoming);
    setOutgoingColumn(detectedOutgoing);
    const detectedAmount = detectHeader(columns, /amount|debit|credit|withdrawal|deposit|paid out|paid in/i, 1);
    setAmountColumn(detectedAmount);
    setDescriptionColumn(detectHeader(columns, /description|details|narration|memo|merchant|payee|reference/i, 2));
  }
  async function downloadSource(batch:Batch){
    setError("");setMessage("");
    try{
      const bytes=await invoke<number[]>("get_import_source_file",{batchId:batch.id});
      if(import.meta.env.MODE==="e2e"){
        const url=URL.createObjectURL(new Blob([new Uint8Array(bytes).buffer]));
        const link=document.createElement("a");link.href=url;link.download=batch.source_file_name;link.click();URL.revokeObjectURL(url);
        setMessage("Source file download started.");
        return;
      }
      const extension=supportedFileFormat(batch.source_file_name);
      const path=await saveDialog({defaultPath:batch.source_file_name,...(extension?{filters:[{name:"Statement file",extensions:[extension]}]}:{})});
      if(!path){setMessage("Source file save cancelled; no file was written.");return;}
      await writeFile(path,new Uint8Array(bytes));
      setMessage("Original statement saved to the selected location.");
    }catch(e){setError(typeof e==="string"?e:"The source file could not be saved.");}
  }
  async function viewRecords(id:string){setSelectedBatch(id);setWorkspaceTab("records");setRecords([]);setReconciliation(null);setOpeningBalance("");setClosingBalance("");try{const batch=batches.find(item=>item.id===id);const [staged,activity,changes,currentReconciliation]=await Promise.all([invoke<StagedRecord[]>("list_staged_import_records",{batchId:id}),invoke<ImportLog[]>("list_import_logs",{batchId:id}),batch?.revision_of_batch_id?invoke<RevisionChange[]>("list_import_revision_changes",{batchId:id}):Promise.resolve(batch?[]:null),invoke<ImportReconciliation>("get_import_reconciliation",{batchId:id})]);setRecords(staged);setLogs(activity);setReconciliation(currentReconciliation);setOpeningBalance(currentReconciliation.opening_balance_minor===null?"":(currentReconciliation.opening_balance_minor/100).toFixed(2));setClosingBalance(currentReconciliation.closing_balance_minor===null?"":(currentReconciliation.closing_balance_minor/100).toFixed(2));if(changes!==null)setRevisionChanges(changes);}catch{setError("Import workspace could not be loaded.");}}
  async function refreshSelectedRecordData(){
    if(!selectedBatch)return;
    const [staged,activity]=await Promise.all([
      invoke<StagedRecord[]>("list_staged_import_records",{batchId:selectedBatch}),
      invoke<ImportLog[]>("list_import_logs",{batchId:selectedBatch}),
    ]);
    setRecords(staged);setLogs(activity);
  }
  async function viewLogs(id:string){await viewRecords(id);setWorkspaceTab("logs");}
  useEffect(()=>{if(initialBatchId&&batches.some(batch=>batch.id===initialBatchId)&&selectedBatch!==initialBatchId){void viewRecords(initialBatchId);onInitialBatchOpened?.();}},[initialBatchId,batches,selectedBatch]);
  async function refreshCategoryRules(){setCategoryRules(await invoke<ImportCategoryRule[]>("list_import_category_rules"));}
  async function confirmTransfer(candidate:ImportTransferCandidate){
    const key=`${candidate.expense_record_id}:${candidate.income_record_id}`;
    let accepted:boolean;
    try{
      accepted=await confirmAction(`Match the outgoing transaction from ${candidate.from_account_name} on ${candidate.expense_date} (“${candidate.expense_description||"No description"}”) with the incoming transaction to ${candidate.to_account_name} on ${candidate.income_date} (“${candidate.income_description||"No description"}”) for ${formatMinor(candidate.amount_minor,candidate.currency_code)}? The two imported transactions will be voided and replaced by one transfer.`);
    }catch{setError("Transfer confirmation could not be opened. No transactions were changed.");return;}
    if(!accepted)return;
    setConfirmingTransferKey(key);setError("");setMessage("");
    try{
      await invoke("confirm_import_transfer_match",{expenseRecordId:candidate.expense_record_id,incomeRecordId:candidate.income_record_id});
    }catch(reason){setError(typeof reason==="string"?reason:"The transfer match could not be applied. No transaction changes were committed.");setConfirmingTransferKey(null);return;}
    setMessage(`Matched ${formatMinor(candidate.amount_minor,candidate.currency_code)} as a transfer from ${candidate.from_account_name} to ${candidate.to_account_name}.`);
    try{await Promise.all([refreshTransferCandidates(),refresh(),refreshSelectedRecordData()]);}
    catch{setError("The transfer was matched, but the updated import lists could not be refreshed.");}
    finally{setConfirmingTransferKey(null);}
  }
  useEffect(()=>{listActiveAccounts().then(setAccounts).catch(()=>setError("Accounts could not be loaded."));Promise.all([listActiveCategories("income"),listActiveCategories("expense")]).then(([income,expense])=>setCategories([...income,...expense])).catch(()=>setError("Categories could not be loaded."));refreshCategoryRules().catch(()=>setError("Import category rules could not be loaded."));refresh().catch(()=>setError("Import batches could not be loaded."));void refreshTransferCandidates();},[]);
  async function selectFile(selected:File|null){
    setHeaders([]);setIncomingColumn("");setOutgoingColumn("");setSpreadsheetKind("unrecognized");setContents("");setSourceBytes([]);setXlsxBytes([]);setSheetNames([]);setSheetName("");setError("");setMessage("");setPdfProgress("");setFileOperation("");setPendingPdfBatchId("");setPdfPassword("");setNeedsPdfPassword(false);setIsFileLoading(false);
    if(!selected){setFile(null);return;}
    if(!supportedFileFormat(selected.name)){setFile(null);setError("This file type is not supported here. Choose a CSV, Excel workbook, or PDF bank/mobile-money statement.");return;}
    if(selected.size>MAX_SOURCE_FILE_BYTES){setFile(null);setError("Statement files must be 25 MiB or smaller. Split a larger statement into smaller files and import them separately.");return;}
    setFile(selected);
    setIsFileLoading(true);
    setFileOperation("Reading selected file…");
    try{
      const bytes=Array.from(new Uint8Array(await selected.arrayBuffer()));setSourceBytes(bytes);
      if(!hasExpectedContainer(selected.name,bytes)){setFile(null);setSourceBytes([]);setError("The file contents do not match its .csv, Excel, or PDF extension. Choose the original financial statement file.");return;}
      if(selected.name.toLowerCase().endsWith(".csv")){
        setFileOperation("Checking CSV columns…");
        const text=await selected.text();setContents(text);
        applySpreadsheetHeaders(await invoke<string[]>("csv_headers",{contents:text}));
      }else if(/\.(xlsx|xls)$/i.test(selected.name)){
        setFileOperation("Opening workbook and reading worksheets…");
        setXlsxBytes(bytes);const sheets=await invoke<string[]>("xlsx_sheet_names",{contents:bytes});setSheetNames(sheets);
        const first=sheets[0]??"";setSheetName(first);
        if(first)applySpreadsheetHeaders(await invoke<string[]>("xlsx_headers",{contents:bytes,sheetName:first,headerRow:Number(headerRow)}));
      }
    }catch(e){setError(typeof e==="string"?e:"The selected file could not be read.");}finally{setIsFileLoading(false);setFileOperation("");}
  }
  async function changeSheet(name:string){setSheetName(name);try{const columns=await invoke<string[]>("xlsx_headers",{contents:xlsxBytes,sheetName:name,headerRow:Number(headerRow)});applySpreadsheetHeaders(columns);}catch(e){setError(typeof e==="string"?e:"Worksheet headers could not be read.");}}
  async function submit(e:FormEvent){
    e.preventDefault();setError("");setMessage("");setPdfProgress("");
    if(!accountId||!file){setError("Choose an account and statement file.");return;}
    const format=supportedFileFormat(file.name);
    if(!format){setError("This file type is not supported. Choose a CSV, Excel workbook, or PDF bank/mobile-money statement.");return;}
    const sourceFormat=format==="xls"?"xlsx":format;
    if(spreadsheetKind==="budget-plan"||spreadsheetKind==="account-list"){
      setError(spreadsheetKind==="budget-plan"?"This spreadsheet looks like a budget plan, not spending history. It has not been imported as transactions.":"This spreadsheet looks like an account list, not transaction history. It has not been imported as transactions.");
      return;
    }
    let id=pendingPdfBatchId;
    let completionMessage="";
    setIsFileLoading(true);
    setFileOperation(format==="pdf"?"Preparing local PDF extraction…":"Reading statement rows and staging records…");
    try{
      if(format==="csv"||format==="xlsx"||format==="xls"){
        if(!dateColumn||(!amountColumn&&!incomingColumn&&!outgoingColumn))throw "Select the date and at least one amount column.";
        const rows=format==="csv"
          ? await invoke<string[][]>("csv_rows",{contents})
          : await invoke<string[][]>("xlsx_rows",{contents:xlsxBytes,sheetName,headerRow:Number(headerRow)});
        if(!containsTransactionRows(rows,dateColumn,amountColumn,incomingColumn,outgoingColumn))throw "This file does not contain transaction rows with a recognizable date and amount. Choose a bank or mobile-money statement rather than a general document or plan.";
        if(!id)id=await invoke<string>("create_import_batch",{request:{account_id:accountId,source_file_name:file.name,source_format:sourceFormat,revision_of_batch_id:revisionBase||null,source_file_contents:sourceBytes}});
        const amountValues=rows.slice(1).map(row=>row[rows[0]?.indexOf(amountColumn)??-1]??"");
        const hasSignedAmounts=amountValues.some(value=>/^\s*-/.test(value));
        const hasDirectionalAmountHeader=isIncomingHeader(amountColumn)||isOutgoingHeader(amountColumn);
        const positiveType=hasDirectionalAmountHeader?positiveAmountType(amountColumn):hasSignedAmounts?"income":"unknown";
        const request={batch_id:id,date_column:dateColumn,description_column:descriptionColumn||null,amount_column:amountColumn,incoming_amount_column:incomingColumn||null,outgoing_amount_column:outgoingColumn||null,positive_amount_type:positiveType,date_format:dateFormat};
        const count=format==="csv"?await invoke<number>("stage_csv_import",{request:{...request,contents}}):await invoke<number>("stage_xlsx_import",{request:{...request,contents:xlsxBytes,sheet_name:sheetName,header_row:Number(headerRow)}});
        if(revisionBase)setRevisionChanges(await invoke<RevisionChange[]>("compare_import_revision",{batchId:id}));
        completionMessage=`Created workspace with ${count} staged rows.`;
      }else if(format==="pdf"){
        let pages: string[];
        let ocrPageNumbers: number[];
        let table: import("./pdfText").PdfTableExtraction | undefined;
        try {
          const { extractPdfTextPages }=await import("./pdfText");
          const extraction=await extractPdfTextPages(new Uint8Array(sourceBytes),pdfPassword||undefined,(progress)=>setPdfProgress(progress.ocr?`Running local OCR on scanned page ${progress.page} of ${progress.totalPages}${progress.ocrProgress===undefined?"":` (${Math.round(progress.ocrProgress*100)}%)`}…`:`Reading PDF page ${progress.page} of ${progress.totalPages}…`));
          pages=extraction.pages;ocrPageNumbers=extraction.ocrPageNumbers;table=ocrPageNumbers.length===0?extraction.table:undefined;
        }
        catch(reason) {
          if(reason==="password-required") throw "PDF_PASSWORD_REQUIRED";
          if(reason==="password-incorrect") throw "The PDF password is incorrect. Check it and try again.";
          if(reason==="extracted-text-too-large") throw "The extracted PDF text exceeds the 100 MiB processing limit.";
          if(reason==="pdf-page-limit-exceeded") throw "This PDF has more than 200 pages. Split it into smaller files and import each part separately.";
          if(reason==="ocr-failed") throw "Local OCR could not read one of the scanned pages. The file remains selected so you can retry or choose another statement.";
          throw "The PDF could not be opened. Check that the file is a readable PDF.";
        }
        const pdfKind=classifyPdfPages(pages);
        if(pdfKind!=="statement")throw pdfKind==="budget-plan"?"This PDF looks like a budget plan, not a bank or mobile-money statement. It has not been imported.":pdfKind==="account-list"?"This PDF looks like an account list, not transaction history. It has not been imported.":"This PDF does not appear to contain bank or mobile-money statement activity. Choose a statement file instead.";
        let pagesToStage=pages;
        let rowTransactionTypes:("income"|"expense"|null)[]|null=null;
        if(table){
          const rows=table.rows.filter(row=>row.amount!==null);
          if(rows.length===0)throw "A statement table was detected, but no dated rows with a clear transaction amount could be identified. No rows were imported.";
          rowTransactionTypes=rows.map(row=>row.transactionType);
          const rowsByPage=new Map<number,string[]>();
          for(const row of rows)rowsByPage.set(row.pageNumber,[...(rowsByPage.get(row.pageNumber)??[]),`${row.date} ${row.description} ${row.amount}`]);
          const pageCount=Math.max(...table.rows.map(row=>row.pageNumber));
          pagesToStage=Array.from({length:pageCount},(_,index)=>(rowsByPage.get(index+1)??[]).join("\n"));
        }
        if(!id)id=await invoke<string>("create_import_batch",{request:{account_id:accountId,source_file_name:file.name,source_format:sourceFormat,revision_of_batch_id:revisionBase||null,source_file_contents:sourceBytes}});
        setPendingPdfBatchId(id);
        const count=rowTransactionTypes
          ? await invoke<number>("stage_pdf_table_rows",{batchId:id,pages:pagesToStage,rowTransactionTypes})
          : await invoke<number>("stage_pdf_extracted_text",{batchId:id,pages:pagesToStage});
        if(table){
          const skipped=table.rows.length-count;
          const classified=rowTransactionTypes?.filter(type=>type!==null).length??0;
          completionMessage=`Detected statement columns: ${table.headers.join(", ")}. Created workspace with ${count} table rows for review; ${classified} clear-direction rows can be confirmed together${skipped>0?`; ${skipped} dated row${skipped===1?"":"s"} without a clear transaction amount were not staged`:""}${ocrPageNumbers.length?`; local OCR processed ${ocrPageNumbers.length} scanned ${ocrPageNumbers.length===1?"page":"pages"}`:""}.`;
        }else{
          completionMessage=`Created workspace with ${count} PDF text lines for manual review${ocrPageNumbers.length?`; local OCR processed ${ocrPageNumbers.length} scanned ${ocrPageNumbers.length===1?"page":"pages"}`:""}.`;
        }
      }
      const stagedRecords=id?await invoke<StagedRecord[]>("list_staged_import_records",{batchId:id}):[];
      if(id&&isEntirelyPreviouslyImported(stagedRecords)){
        await invoke<number>("finalize_import_batch",{batchId:id});
        setMessage(`This statement was already imported. All ${stagedRecords.length} transactions are already in your ledger; no transactions were added again.`);
      }else setMessage(completionMessage);
      setPendingPdfBatchId("");setPdfPassword("");setNeedsPdfPassword(false);
      setFile(null);setContents("");setSourceBytes([]);setXlsxBytes([]);setHeaders([]);await refresh();
      if(id)await viewRecords(id);
    }catch(e){
      if(e==="PDF_PASSWORD_REQUIRED"||e==="The PDF password is incorrect. Check it and try again."){
        setPendingPdfBatchId(id);setNeedsPdfPassword(true);
        setMessage("This PDF is password-protected. Enter its password below to continue extraction.");
      }
      setError(typeof e==="string"&&e!=="PDF_PASSWORD_REQUIRED"?e:"");
      if(e==="PDF_PASSWORD_REQUIRED")setError("");
      if(typeof e!=="string")setError("Import could not be staged.");
    }finally{setIsFileLoading(false);setFileOperation("");setPdfProgress("");}
  }
  function startCorrection(row:StagedRecord){setError("");setMessage("");setSelectedRecord(row);setCorrectDate(row.normalized_date??"");setCorrectAmount(row.normalized_amount_minor===null?"":(row.normalized_amount_minor/100).toFixed(2));setCorrectType(row.transaction_type??"expense");setCorrectDescription(row.normalized_description??row.original_description??"");}
  async function saveCorrection(e:FormEvent){e.preventDefault();if(!selectedRecord)return;const datePart=correctDate.slice(0,10);const minor=Math.round(Number(correctAmount)*100);if(!Number.isSafeInteger(minor)||minor<=0||!datePart){setError("Enter a valid date and positive amount.");return;}try{await invoke("correct_import_record",{request:{record_id:selectedRecord.id,normalized_date:`${datePart}T00:00:00Z`,amount_minor:minor,transaction_type:correctType,description:correctDescription||null}});setSelectedRecord(null);if(batches.find(batch=>batch.id===selectedBatch)?.revision_of_batch_id)await invoke("compare_import_revision",{batchId:selectedBatch});setMessage("Staged record corrected.");await viewRecords(selectedBatch);}catch(e){setError(typeof e==="string"?e:"Correction could not be saved.");}}
  function previewCategory(row:StagedRecord):string{
    if(row.matched_transfer)return "Transfer";
    const description=normalizeCategoryMatchText(row.normalized_description??row.original_description??"");
    const matching=categoryRules.flatMap(rule=>{
      if(row.transaction_type!==rule.category_type)return [];
      const score=categoryMatchScore(description,normalizeCategoryMatchText(rule.match_text));
      return score?[{rule,score}]:[];
    });
    if(matching.length){
      const bestScore=matching.reduce((best,current)=>current.score[0]>best[0]||current.score[0]===best[0]&&current.score[1]>best[1]?current.score:best,matching[0].score);
      const best=matching.filter(match=>match.score[0]===bestScore[0]&&match.score[1]===bestScore[1]);
      if(new Set(best.map(match=>match.rule.category_id)).size===1)return best[0].rule.category_name;
      return "Uncategorized — overlapping rules";
    }
    return row.allocations.length===0?"Uncategorized":row.allocations.map(allocation=>categories.find(category=>category.id===allocation.category_id)?.name??"Category").join(", ");
  }
  async function createImportCategory(event:FormEvent){
    event.preventDefault();setNewCategoryError("");setNewCategoryMessage("");
    const name=newCategoryName.trim();
    const matchTexts=[...new Set(newCategoryPhrases.split(/[\n,;]/).map(value=>value.trim()).filter(Boolean))];
    if(!name||!matchTexts.length){setNewCategoryError("Enter a category name and at least one identifying phrase.");return;}
    setNewCategoryBusy(true);
    try{
      const category=await invoke<Category>("create_category",{name,categoryType:newCategoryType});
      try{await invoke<{rules:ImportCategoryRule[];categorized_transaction_count:number}>("save_import_category_rule",{categoryId:category.id,categoryName:name,categoryType:newCategoryType==="income"?"income":"expense",matchTexts});}
      catch(reason){await invoke("delete_category",{id:category.id}).catch(()=>undefined);throw reason;}
      setNewCategoryName("");setNewCategoryPhrases("");
      await Promise.all([refreshCategoryRules(),Promise.all([listActiveCategories("income"),listActiveCategories("expense")]).then(([income,expense])=>setCategories([...income,...expense]))]);
      setNewCategoryMessage(`“${name}” was added. Manage categories and suggestions from the Categories page.`);
    }catch(reason){setNewCategoryError(typeof reason==="string"?reason:"The category could not be created.");}
    finally{setNewCategoryBusy(false);}
  }
  async function finalize(id:string){
    if(id===selectedBatch&&reconciliation?.outcome==="discrepancy"){
      setError("Resolve the statement balance discrepancy before importing this batch.");
      return;
    }
    const isRevision=Boolean(batches.find(batch=>batch.id===id)?.revision_of_batch_id);
    const ready=records.filter(isEligibleImportRecord).length;
    const possibleDuplicates=records.filter(row=>row.validation_status==="valid"&&row.transaction_type&&row.duplicate_status==="probable"&&row.review_status!=="skipped").length;
    const needsReview=records.filter(row=>row.review_status!=="skipped"&&(row.validation_status!=="valid"||!row.transaction_type)).length;
    const skipped=records.filter(row=>row.review_status==="skipped").length;
    if(!isRevision&&ready===0){setError("There are no valid, direction-classified, non-duplicate transactions ready to import.");return;}
    setPendingFinalization({batchId:id,isRevision,ready,possibleDuplicates,needsReview,skipped});
  }
  async function confirmFinalization(){
    if(!pendingFinalization||isFinalizing)return;
    const {batchId,isRevision}=pendingFinalization;
    setIsFinalizing(true);
    setError("");setMessage("");
    let count:number;
    try{
      count=await invoke<number>("finalize_import_batch",{batchId});
    }catch(error){
      setPendingFinalization(null);
      setError(typeof error==="string"?error:"The import could not be completed. Check the workspace logs.");
      setIsFinalizing(false);
      return;
    }
    setPendingFinalization(null);
    setMessage(`${isRevision?"Finalized":"Imported"} ${count} transaction${count===1?"":"s"}. ${isRevision?"":"Excluded rows remain available in this workspace and were not posted."}`);
    try{
      await Promise.all([refresh(),refreshTransferCandidates()]);await viewRecords(batchId);
    }catch{setError("The import completed, but its workspace could not be refreshed.");}
    finally{setIsFinalizing(false);}
  }
  async function checkReconciliation(id:string){
    setError("");setMessage("");
    const opening=parseBalanceMinor(openingBalance),closing=parseBalanceMinor(closingBalance);
    if(opening===undefined||closing===undefined){setError("Enter balances with up to two decimal places, or leave both blank to continue without a balance check.");return;}
    if((opening===null)!==(closing===null)){setError("Enter both the opening and closing balance, or leave both blank.");return;}
    setIsReconciling(true);
    try{
      const result=await invoke<ImportReconciliation>("reconcile_import_batch",{request:{batch_id:id,opening_balance_minor:opening===null?null:opening,closing_balance_minor:closing===null?null:closing}});
      setReconciliation(result);setMessage(result.outcome==="reconciled"?"Statement balances match the staged transactions.":result.outcome==="discrepancy"?"":"Balance check marked unavailable. You can continue after reviewing the staged rows.");
      const [activity]=await Promise.all([invoke<ImportLog[]>("list_import_logs",{batchId:id}),refresh()]);setLogs(activity);
    }catch(reason){setError(typeof reason==="string"?reason:"Statement balance check could not be completed. Review all staged dates, amounts, and transaction directions.");}
    finally{setIsReconciling(false);}
  }
  async function discardBatch(batch:Batch){
    setError("");setMessage("");
    let confirmed:boolean;
    try{confirmed=await confirmAction(`Discard the unfinished workspace for “${batch.source_file_name}”? It will become read-only. The source file remains available during its 90-day retention period.`);}
    catch{setError("The confirmation dialog could not be opened. Check the app dialog permission and try again.");return;}
    if(!confirmed){setMessage("Discard cancelled.");return;}
    try{await invoke("discard_import_batch",{batchId:batch.id});}
    catch(e){setError(typeof e==="string"?e:"Only an unfinished workspace can be discarded.");return;}
    if(selectedBatch===batch.id){setSelectedBatch("");setRecords([]);setLogs([]);}
    setMessage("Import workspace discarded.");
    try{await refresh();}
    catch{setError("The workspace was discarded, but the history list could not be refreshed.");}
  }
  async function resolveRevision(changeId:string,resolution:string){try{await invoke("set_import_revision_resolution",{request:{change_id:changeId,resolution}});setMessage("Statement change decision saved.");await viewRecords(selectedBatch);}catch(e){setError(typeof e==="string"?e:"That action cannot be applied to this statement change.");}}
  const selectedBatchIsDiscarded = batches.some(batch=>batch.id===selectedBatch&&batch.status==="discarded");
  const selectedBatchRecord=batches.find(batch=>batch.id===selectedBatch);
  const reconciliationBlocksImport=selectedBatchRecord?.status==="review"&&reconciliation?.outcome==="discrepancy";
  const selectedCurrency=accounts.find(account=>account.id===selectedBatchRecord?.account_id)?.currency_code??"KES";
  const eligibleRows=records.filter(isEligibleImportRecord);
  const eligibleReviewCount=eligibleRows.length;
  const uncategorizedReadyCount=eligibleRows.filter(row=>previewCategory(row).startsWith("Uncategorized")).length;
  const possibleDuplicateCount=records.filter(row=>row.validation_status==="valid"&&row.transaction_type&&row.duplicate_status==="probable"&&row.review_status!=="skipped").length;
  const alreadyExistsCount=records.filter(isAlreadyImportedRecord).length;
  const allRecordsAlreadyExist=isEntirelyPreviouslyImported(records);
  const needsReviewCount=records.filter(row=>row.review_status!=="skipped"&&(row.validation_status!=="valid"||!row.transaction_type)).length;
  const skippedCount=records.filter(row=>row.review_status==="skipped").length;
  const detectedCategoryCounts=Array.from(records.reduce((counts,row)=>{
    const category=previewCategory(row);
    counts.set(category,(counts.get(category)??0)+1);
    return counts;
  },new Map<string,number>())).map(([category,count])=>({category,count})).sort((left,right)=>left.category.localeCompare(right.category));
  return <div className="imports-screen space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-4"><div><p className="workspace-accent font-mono text-xs font-semibold uppercase tracking-[0.1em]">04 / Ledger pipeline / Ingestion</p><h1 className="mt-1 text-3xl font-semibold tracking-tight">Financial Data Import</h1><p className="workspace-muted mt-2 text-sm">Create category rules, import a statement, and post all safe transactions together. Money in is income; money out is expense.</p></div></header>
    <form onSubmit={submit} className="workspace-panel grid gap-4 rounded-xl p-5 sm:p-6 md:grid-cols-3">
      <h2 className="text-lg font-semibold md:col-span-3">Start a new import</h2>
      <label className="text-sm font-medium">Account<select value={accountId} onChange={e=>setAccountId(e.target.value)} className="mt-1 block w-full rounded border px-3 py-2"><option value="">Choose account</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
      <div className="statement-dropzone text-center md:col-span-3" onDragOver={event=>event.preventDefault()} onDrop={event=>{event.preventDefault();void selectFile(event.dataTransfer.files[0]??null);}}><span className="statement-drop-title">Choose a bank or mobile-money statement</span><span className="workspace-muted text-sm">Drop a CSV, Excel workbook, or PDF here, or browse for a file. Maximum size: 25 MiB.</span><button type="button" className="statement-pick-button" disabled={Boolean(pendingPdfBatchId)||isFileLoading} onClick={()=>document.getElementById("statement-file-input")?.click()}>{isFileLoading?"Processing…":"Choose file"}</button><input id="statement-file-input" aria-label="Statement file" type="file" accept=".csv,.xls,.xlsx,.pdf" disabled={Boolean(pendingPdfBatchId)||isFileLoading} onChange={e=>void selectFile(e.target.files?.[0]??null)} className="statement-file-input"/>{file&&<p className="selected-statement-name" aria-live="polite">Selected file: <strong>{file.name}</strong></p>}</div>
      {spreadsheetKind==="budget-plan"&&<div role="alert" className="md:col-span-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">The column names look like a budget plan, so this file is blocked from transaction import. Open Budgeting and select the file there to load its rows into a reviewable plan template.{navigate&&<button type="button" onClick={()=>navigate("Budgeting")} className="ml-2 font-semibold underline">Open Budgeting</button>}</div>}
      {spreadsheetKind==="account-list"&&<div role="alert" className="md:col-span-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">The column names look like an account list, so this file is blocked from transaction import. Open Accounts and select the file there to review and import it; account numbers are not retained.{navigate&&<button type="button" onClick={()=>navigate("Accounts")} className="ml-2 font-semibold underline">Open Accounts</button>}</div>}
      {spreadsheetKind==="unrecognized"&&headers.length>0&&<p className="md:col-span-3 text-sm text-slate-600">Standard statement fields were not recognized. Map the date and amount columns below; before saving a workspace, ETracker checks that the mapped rows contain transaction-like dates and amounts.</p>}
      {isFileLoading&&<div role="status" aria-live="polite" className="md:col-span-3 flex items-center gap-2 rounded-md border border-[var(--workspace-line)] bg-[var(--workspace-subtle-surface)] px-3 py-2 text-sm"><LoaderCircle aria-hidden="true" size={17} className="shrink-0 animate-spin text-[var(--workspace-accent)]"/><span>{pdfProgress||fileOperation||"Processing statement…"}</span></div>}
      {needsPdfPassword&&<label className="text-sm font-medium md:col-span-3">PDF password<input aria-label="PDF password" type="password" autoComplete="current-password" value={pdfPassword} onChange={e=>setPdfPassword(e.target.value)} className="mt-1 block w-full max-w-md rounded border px-3 py-2"/></label>}
      {batches.some(b=>b.status==="finalized")&&<label className="text-sm font-medium md:col-span-3">Compare with a previous statement<select value={revisionBase} onChange={e=>setRevisionBase(e.target.value)} disabled={!accountId} className="mt-1 block w-full rounded border p-2"><option value="">New statement</option>{batches.filter(b=>b.account_id===accountId&&b.status==="finalized").map(b=><option key={b.id} value={b.id}>{b.source_file_name} · {new Date(b.created_at).toLocaleDateString()}</option>)}</select><span className="mt-1 block text-xs font-normal text-slate-500">Revised imports are compared only with the finalized statement you select.</span></label>}
      {sheetNames.length>0&&<><label className="text-sm font-medium">Worksheet<select value={sheetName} onChange={e=>void changeSheet(e.target.value)} className="mt-1 block w-full rounded border p-2">{sheetNames.map(s=><option key={s}>{s}</option>)}</select></label><label className="text-sm font-medium">Header row<input type="number" min="1" value={headerRow} onChange={e=>setHeaderRow(e.target.value)} onBlur={()=>sheetName&&void changeSheet(sheetName)} className="mt-1 block w-full rounded border p-2"/></label></>}
      {headers.length>0&&<>
        <label>Date column<select value={dateColumn} onChange={e=>setDateColumn(e.target.value)} className="mt-1 block w-full rounded border p-2">{headers.map(h=><option key={h}>{h}</option>)}</select></label>
        {incomingColumn||outgoingColumn?<>
          <label>Money in column<select value={incomingColumn} onChange={e=>setIncomingColumn(e.target.value)} className="mt-1 block w-full rounded border p-2"><option value="">None detected</option>{headers.map(h=><option key={h}>{h}</option>)}</select></label>
          <label>Money out column<select value={outgoingColumn} onChange={e=>setOutgoingColumn(e.target.value)} className="mt-1 block w-full rounded border p-2"><option value="">None detected</option>{headers.map(h=><option key={h}>{h}</option>)}</select></label>
        </>:<label>Amount column<select value={amountColumn} onChange={e=>setAmountColumn(e.target.value)} className="mt-1 block w-full rounded border p-2">{headers.map(h=><option key={h}>{h}</option>)}</select></label>}
        <label>Description column<select value={descriptionColumn} onChange={e=>setDescriptionColumn(e.target.value)} className="mt-1 block w-full rounded border p-2"><option value="">None</option>{headers.map(h=><option key={h}>{h}</option>)}</select></label>
        <label>Date format<select aria-label="Date format" value={dateFormat} onChange={e=>setDateFormat(e.target.value)} className="mt-1 block w-full rounded border p-2"><option value="iso_date">YYYY-MM-DD</option><option value="day_month_year_slash">DD/MM/YYYY</option><option value="month_day_year_slash">MM/DD/YYYY</option><option value="day_month_year_dash">DD-MM-YYYY</option><option value="rfc3339">RFC 3339 with timezone</option></select></label>
        <p className="md:col-span-3 text-xs text-slate-600">Direction is detected from separate money-in/money-out columns or signed amounts. Rows with unclear direction are excluded instead of misclassified.</p>
        {!incomingColumn&&!outgoingColumn&&!isIncomingHeader(amountColumn)&&!isOutgoingHeader(amountColumn)&&<p className="md:col-span-3 text-xs text-amber-800">An unsigned generic amount does not show whether money came in or went out, so those rows remain unclassified. Use separate money-in/money-out columns or a signed amount column.</p>}
      </>}
      {error&&<p role="alert" className="md:col-span-3 text-sm text-rose-700">{error}</p>}{message&&<p role="status" className="md:col-span-3 text-sm text-emerald-700">{message}</p>}<button disabled={isFileLoading} className="w-fit rounded bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">{isFileLoading?"Processing statement…":needsPdfPassword?"Unlock PDF and continue":"Create import workspace"}</button>
    </form>
    <section className="workspace-panel rounded-xl p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-semibold">Categories for imports</h2><p className="workspace-muted mt-1 text-sm">Create a category here when you need one. Edit categories, matching rules, and suggestions from the Categories page.</p></div>{navigate&&<button type="button" onClick={()=>navigate("Categories")} className="rounded border border-[var(--workspace-line)] px-3 py-2 text-sm font-semibold hover:bg-[var(--workspace-subtle-surface)]">Manage categories →</button>}</div>
      <button type="button" aria-expanded={newCategoryOpen} aria-controls="import-category-form" onClick={()=>setNewCategoryOpen(open=>!open)} className="mt-4 w-fit rounded border border-[var(--workspace-line)] px-3 py-2 text-sm font-semibold hover:bg-[var(--workspace-subtle-surface)]">{newCategoryOpen?"Close category form":"Create a category"}</button>
      {newCategoryOpen&&<form id="import-category-form" onSubmit={createImportCategory} className="mt-3 grid gap-3 rounded border border-[var(--workspace-line)] bg-[var(--workspace-subtle-surface)] p-4 md:grid-cols-3">
          <label className="text-sm font-medium">Category name<input aria-label="New category name" required maxLength={100} value={newCategoryName} onChange={event=>setNewCategoryName(event.target.value)} className="mt-1 block w-full rounded border px-3 py-2"/></label>
          <label className="text-sm font-medium">Type<select aria-label="New category type" value={newCategoryType} onChange={event=>setNewCategoryType(event.target.value as "income"|"expense"|"emergency")} className="mt-1 block w-full rounded border p-2"><option value="expense">Expense</option><option value="income">Income</option><option value="emergency">Emergency</option></select></label>
          <label className="text-sm font-medium">Description phrases<textarea aria-label="New category phrases" required rows={2} value={newCategoryPhrases} onChange={event=>setNewCategoryPhrases(event.target.value)} placeholder="Separate phrases with commas or new lines" className="mt-1 block w-full rounded border px-3 py-2"/></label>
          {newCategoryError&&<p role="alert" className="text-sm text-rose-700 md:col-span-3">{newCategoryError}</p>}{newCategoryMessage&&<p role="status" className="text-sm text-emerald-700 md:col-span-3">{newCategoryMessage}</p>}
          <button disabled={newCategoryBusy} className="w-fit rounded bg-emerald-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-60">{newCategoryBusy?"Saving…":"Add category"}</button>
        </form>}
    </section>
    <section className="workspace-panel rounded-xl p-5 sm:p-6">
      <h2 className="mb-3 text-lg font-semibold">Past ingestions</h2>
      {batches.length===0?<p className="workspace-muted text-sm">No imports yet.</p>:<ul className="divide-y border-y">{batches.map(b=><li key={b.id} className="workspace-row flex flex-col gap-3 py-4 text-sm sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="break-all font-medium">{b.source_file_name}</span>
            <span>{accounts.find(a=>a.id===b.account_id)?.name??"Account"}</span>
          </div>
          <div className="workspace-muted mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <span className="capitalize">Status: {b.status}</span>
          </div>
        </div>
        <div role="group" aria-label={`Actions for ${b.source_file_name}`} className="flex flex-wrap items-center gap-2 sm:justify-end">
          <button type="button" onClick={()=>void downloadSource(b)} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 shadow-sm hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2">Download source</button>
          <button type="button" onClick={()=>void viewRecords(b.id)} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 shadow-sm hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2">Records</button>
          <button type="button" onClick={()=>void viewLogs(b.id)} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 shadow-sm hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2">Audit log</button>
          {b.status==="review"&&selectedBatch===b.id&&!b.revision_of_batch_id&&<button type="button" onClick={()=>void finalize(b.id)} disabled={eligibleReviewCount===0||reconciliationBlocksImport} className="rounded-md border border-emerald-700 bg-emerald-700 px-3 py-1.5 font-semibold text-white shadow-sm hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2">Import {eligibleReviewCount} transaction{eligibleReviewCount===1?"":"s"}</button>}
          {b.status==="review"&&selectedBatch===b.id&&Boolean(b.revision_of_batch_id)&&<button type="button" onClick={()=>void finalize(b.id)} className="rounded-md border border-emerald-700 bg-emerald-700 px-3 py-1.5 font-semibold text-white shadow-sm hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2">Apply revised statement</button>}
          {b.status==="review"&&<button type="button" onClick={()=>void discardBatch(b)} className="rounded-md border border-rose-300 bg-white px-3 py-1.5 font-medium text-rose-700 shadow-sm hover:bg-rose-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-600 focus-visible:ring-offset-2">Discard</button>}
        </div>
      </li>)}</ul>}
    </section>
    <section aria-label="Potential transfers between accounts" className="workspace-panel rounded-xl p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Potential transfers between accounts</h2>
          <p className="workspace-muted mt-1 max-w-3xl text-sm">Matches pair an imported expense and income with the same amount and currency, on dates no more than three days apart. Review both accounts and descriptions; nothing changes until you confirm a match.</p>
        </div>
        <button type="button" onClick={()=>void refreshTransferCandidates()} disabled={isLoadingTransfers||confirmingTransferKey!==null} className="rounded-md border border-[var(--workspace-line)] px-3 py-2 text-sm font-semibold hover:bg-[var(--workspace-subtle-surface)] disabled:opacity-60">{isLoadingTransfers?"Checking…":"Refresh matches"}</button>
      </div>
      {isLoadingTransfers&&transferCandidates.length===0?<p role="status" className="workspace-muted mt-4 text-sm">Checking imported transactions for possible transfers…</p>:transferCandidates.length===0?<p className="workspace-muted mt-4 rounded border border-dashed p-4 text-sm">No possible cross-account transfers found in finalized statements.</p>:<ul className="mt-4 divide-y border-y">{transferCandidates.map(candidate=>{
        const key=`${candidate.expense_record_id}:${candidate.income_record_id}`;
        return <li key={key} className="flex flex-col gap-3 py-4 text-sm sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="font-semibold">{candidate.from_account_name} → {candidate.to_account_name} · {formatMinor(candidate.amount_minor,candidate.currency_code)}</p>
            <p className="workspace-muted mt-1">Outgoing · {candidate.expense_date} · {candidate.expense_description||"No description"}</p>
            <p className="workspace-muted">Incoming · {candidate.income_date} · {candidate.income_description||"No description"}</p>
          </div>
          <button type="button" onClick={()=>void confirmTransfer(candidate)} disabled={confirmingTransferKey!==null} className="w-fit shrink-0 rounded-md border border-emerald-700 px-3 py-2 font-semibold text-emerald-800 hover:bg-emerald-50 disabled:cursor-wait disabled:opacity-60">{confirmingTransferKey===key?"Matching…":"Match as transfer"}</button>
        </li>;
      })}</ul>}
    </section>
    {selectedBatch&&<section className="workspace-panel rounded-xl p-5 sm:p-6">
      <h2 className="mb-3 text-lg font-semibold">Import workspace</h2>
      {selectedBatchIsDiscarded&&<p className="mb-3 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">This workspace was discarded and is read-only. Its source remains available until the 90-day retention period ends.</p>}
      {!selectedBatchIsDiscarded&&selectedBatchRecord?.status==="review"&&<section aria-labelledby="statement-reconciliation-title" className="mb-5 rounded-lg border border-[var(--workspace-line)] bg-[var(--workspace-subtle-surface)] p-4">
        <div className="flex flex-wrap items-start justify-between gap-4"><div><h3 id="statement-reconciliation-title" className="font-semibold">Check statement balances <span className="workspace-muted font-normal">· optional</span></h3><p className="workspace-muted mt-1 max-w-3xl text-sm">Enter the statement’s opening and closing balances. ETracker compares the closing balance with the opening balance plus reviewed income and expenses. Leave both blank if the statement does not provide balances.</p></div>
          {reconciliation&&<StatusChip tone={reconciliation.outcome==="reconciled"?"positive":reconciliation.outcome==="discrepancy"?"negative":"warning"}>{reconciliation.outcome==="reconciled"?"Balances match":reconciliation.outcome==="discrepancy"?"Difference found":"Unavailable"}</StatusChip>}
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <label className="text-sm font-medium">Opening balance ({selectedCurrency})<input aria-label="Statement opening balance" inputMode="decimal" value={openingBalance} onChange={event=>setOpeningBalance(event.target.value)} placeholder="e.g. 12500.00" className="mt-1 block w-full rounded border border-[var(--workspace-line)] bg-[var(--workspace-surface)] px-3 py-2" disabled={isReconciling}/></label>
          <label className="text-sm font-medium">Closing balance ({selectedCurrency})<input aria-label="Statement closing balance" inputMode="decimal" value={closingBalance} onChange={event=>setClosingBalance(event.target.value)} placeholder="e.g. 11850.00" className="mt-1 block w-full rounded border border-[var(--workspace-line)] bg-[var(--workspace-surface)] px-3 py-2" disabled={isReconciling}/></label>
          <button type="button" onClick={()=>void checkReconciliation(selectedBatch)} disabled={isReconciling} className="rounded-md border border-[var(--workspace-line)] bg-[var(--workspace-surface)] px-4 py-2 text-sm font-semibold hover:bg-[var(--workspace-subtle-surface)] disabled:opacity-60">{isReconciling?"Checking…":"Check balances"}</button>
        </div>
        {reconciliation?.expected_closing_balance_minor!==null&&reconciliation?.expected_closing_balance_minor!==undefined&&<p className="mt-3 text-sm">Calculated closing balance: <strong>{formatMinor(reconciliation.expected_closing_balance_minor,selectedCurrency)}</strong>{reconciliation.difference_minor!==null&&<> · Difference: <strong>{formatMinor(reconciliation.difference_minor,selectedCurrency)}</strong></>}</p>}
        {reconciliation?.explanation&&<p role={reconciliation.outcome==="discrepancy"?"alert":"status"} className={`mt-2 text-sm ${reconciliation.outcome==="discrepancy"?"font-medium text-rose-800":"workspace-muted"}`}>{reconciliation.explanation}{reconciliation.outcome==="discrepancy"&&" Correct the staged rows or statement balances, then check again; importing is blocked until the difference is resolved."}</p>}
      </section>}
      {!selectedBatchIsDiscarded&&selectedBatchRecord?.status==="review"&&!selectedBatchRecord.revision_of_batch_id&&<div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-4"><div><p className="font-semibold">{eligibleReviewCount} transactions ready to import</p><p className="workspace-muted mt-1 text-sm">{reconciliationBlocksImport?"Resolve the statement balance difference before importing.":"You can import now; checking individual rows is optional. Unmatched categories will be uncategorized."}</p></div><button type="button" onClick={()=>void finalize(selectedBatch)} disabled={eligibleReviewCount===0||reconciliationBlocksImport} className="rounded-md bg-emerald-700 px-4 py-2 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">Import now</button></div>}
      {revisionChanges.length>0&&<div className="mb-5 overflow-x-auto border p-4"><h3 className="mb-2 font-semibold">Revised statement comparison</h3><p className="mb-3 text-sm text-slate-600">Review additions, removals and changes against the finalized statement. Possible matches are kept visible for review.</p><table className="w-full text-left text-sm"><thead><tr className="border-b"><th className="p-2">Change</th><th className="p-2">Previous statement</th><th className="p-2">Revised statement</th><th className="p-2">Review note</th><th className="p-2">Action</th></tr></thead><tbody>{revisionChanges.map(change=><tr key={change.id} className="border-b"><td className="p-2 capitalize">{change.change_type}</td><td className="p-2">Row {change.original_source_row_reference??"—"} · {change.original_date?.slice(0,10)??"—"} · {change.original_type??"—"} · {change.original_amount_minor===null?"—":(change.original_amount_minor/100).toFixed(2)} · {change.original_description??"No description"}</td><td className="p-2">Row {change.revised_source_row_reference??"—"} · {change.revised_date?.slice(0,10)??"—"} · {change.revised_type??"—"} · {change.revised_amount_minor===null?"—":(change.revised_amount_minor/100).toFixed(2)} · {change.revised_description??"No description"}</td><td className="p-2">{change.manual_conflict?"Previously edited or otherwise changed; explicit review required":change.change_type==="ambiguous"?"Multiple possible matches; review required":"—"}</td><td className="p-2">{change.change_type==="unchanged"?<span className="text-slate-500">Keep original</span>:<select aria-label={`Review change ${change.id}`} value={change.resolution??""} onChange={e=>void resolveRevision(change.id,e.target.value)} className="rounded border p-1"><option value="">Choose action</option><option value="keep_original">Keep original</option><option value="use_revised">Use revised and reverse if needed</option><option value="merge" disabled={change.change_type!=="modified"||change.original_date!==change.revised_date||change.original_amount_minor!==change.revised_amount_minor||change.original_type!==change.revised_type}>Merge compatible details</option></select>}</td></tr>)}</tbody></table></div>}
      <nav aria-label="Import workspace views" className="mb-3 flex gap-4 border-b text-sm"><button type="button" aria-current={workspaceTab==="records"?"page":undefined} onClick={()=>setWorkspaceTab("records")} className="pb-2">Records</button><button type="button" aria-current={workspaceTab==="categories"?"page":undefined} onClick={()=>setWorkspaceTab("categories")} className="pb-2">Detected categories</button><button type="button" aria-current={workspaceTab==="logs"?"page":undefined} onClick={()=>setWorkspaceTab("logs")} className="pb-2">Logs</button></nav>
      {workspaceTab==="logs"?<ol className="divide-y border-y">{logs.map(log=><li key={log.id} className="py-3 text-sm"><time className="mr-3 text-slate-500">{log.timestamp}</time><span className="mr-3 font-medium">{log.stage} · {log.severity}</span>{log.message}{log.record_id&&<span className="ml-2 text-slate-500">(row record)</span>}{log.corrective_action&&<p className="mt-1 text-slate-600">{log.corrective_action}</p>}</li>)}{logs.length===0&&<li className="py-4 text-sm text-slate-500">No processing activity yet.</li>}</ol>:workspaceTab==="categories"?<section aria-label="Detected category summary"><p className="workspace-muted mb-3 text-sm">Categories inferred from staged rows and existing category rules. Counts include rows that may still need correction or may be excluded from posting.</p>{detectedCategoryCounts.length===0?<p className="workspace-muted rounded border border-dashed p-4 text-sm">No staged rows have been classified yet.</p>:<ul className="divide-y border-y">{detectedCategoryCounts.map(({category,count})=><li key={category} className="flex items-center justify-between gap-4 py-3 text-sm"><span>{category}</span><strong className="tabular-nums">{count} transaction{count===1?"":"s"}</strong></li>)}</ul>}</section>:<>
        {records.length>0&&<div aria-label="Import row summary" className="mb-4 rounded-lg border bg-slate-50 p-3 text-sm">{allRecordsAlreadyExist?<p><strong>{alreadyExistsCount}</strong> transaction{alreadyExistsCount===1?" already exists":"s already exist"} in your ledger. This repeat statement added nothing.</p>:<><p><strong>{eligibleReviewCount}</strong> ready to import; <strong>{uncategorizedReadyCount}</strong> of those will be uncategorized.</p>{alreadyExistsCount>0&&<p className="mt-1"><strong>{alreadyExistsCount}</strong> already-imported transaction{alreadyExistsCount===1?" is":"s are"} excluded from this import.</p>}{possibleDuplicateCount>0&&<p className="mt-1"><strong>{possibleDuplicateCount}</strong> possible duplicate{possibleDuplicateCount===1?" is":"s are"} withheld to avoid double-posting. These are rows with a matching date, amount, type, and description in this account.</p>}{needsReviewCount>0&&<p className="mt-1"><strong>{needsReviewCount}</strong> row{needsReviewCount===1?" needs":"s need"} date, amount, or direction review.</p>}{skippedCount>0&&<p className="mt-1"><strong>{skippedCount}</strong> row{skippedCount===1?" was":"s were"} skipped.</p>}</>}</div>}
        <details className="mt-4">
          <summary className="cursor-pointer rounded border px-3 py-2 text-sm font-medium">Review rows (optional) · {records.length}</summary>
          <div className="mt-3 overflow-auto border-y"><table className="w-full text-left text-sm"><thead><tr>{["Row","Date","Description","Category","Amount","Type","Import status","Duplicate check","Actions"].map(column=><th key={column} className="p-2">{column}</th>)}</tr></thead><tbody>{records.map(row=>{const eligible=isEligibleImportRecord(row);const alreadyExists=row.duplicate_status==="high_confidence";const imported=selectedBatchRecord?.status==="finalized"&&!selectedBatchRecord.revision_of_batch_id&&row.review_status!=="skipped";return <tr key={row.id} className="border-t"><td className="p-2">{row.source_row_reference}</td><td className="p-2">{row.normalized_date??row.original_date??"—"}</td><td className="p-2">{row.normalized_description??row.original_description??"—"}</td><td className="p-2">{previewCategory(row)}</td><td className="p-2">{row.normalized_amount_minor===null?row.original_amount:(row.normalized_amount_minor/100).toFixed(2)}</td><td className="p-2 capitalize">{row.transaction_type??"Unclear direction"}</td><td className="p-2">{row.matched_transfer?"Matched as transfer":alreadyExists?"Already exists — not reimported":imported?"Imported":eligible?"Ready to import":row.validation_status!=="valid"?"Needs correction — excluded":row.duplicate_status==="probable"?"Possible duplicate — excluded":row.review_status==="skipped"?"Skipped":"Uncertain — excluded"}</td><td className="p-2">{alreadyExists?"Already exists":row.duplicate_status==="probable"?"Possible match":row.duplicate_status}</td><td className="p-2">{!selectedBatchIsDiscarded&&<button type="button" onClick={()=>startCorrection(row)} className="text-emerald-800 underline">Correct</button>}</td></tr>;})}</tbody></table>{records.length===0&&<p className="p-6 text-sm text-slate-500">No staged rows.</p>}</div>
          {!selectedBatchIsDiscarded&&selectedRecord&&<form id="import-record-editor" onSubmit={saveCorrection} className="mt-4 grid gap-3 border p-4 md:grid-cols-4"><h3 className="font-semibold md:col-span-4">Correct row {selectedRecord.source_row_reference}</h3><label>Date<input type="date" value={correctDate.slice(0,10)} onChange={e=>setCorrectDate(e.target.value)} className="mt-1 block w-full rounded border p-2"/></label><label>Amount<input value={correctAmount} onChange={e=>setCorrectAmount(e.target.value)} className="mt-1 block w-full rounded border p-2"/></label><label>Type<select value={correctType} onChange={e=>setCorrectType(e.target.value)} className="mt-1 block w-full rounded border p-2"><option value="income">Income</option><option value="expense">Expense</option></select></label><label>Description<input value={correctDescription} onChange={e=>setCorrectDescription(e.target.value)} className="mt-1 block w-full rounded border p-2"/></label><div className="md:col-span-4"><button className="rounded bg-emerald-700 px-3 py-2 text-white">Save correction</button><button type="button" onClick={()=>setSelectedRecord(null)} className="ml-3 px-3 py-2">Cancel</button></div></form>}
        </details>
      </>}
    </section>}
    {pendingFinalization&&<div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4" onKeyDown={event=>{if(event.key==="Escape"&&!isFinalizing)setPendingFinalization(null);}}>
      <div role="alertdialog" aria-modal="true" aria-labelledby="finalize-import-title" aria-describedby="finalize-import-description" className="workspace-dialog w-full max-w-lg rounded-2xl border border-[var(--workspace-line)] bg-[var(--workspace-surface)] p-6 text-[var(--workspace-text)] shadow-2xl">
        <h2 id="finalize-import-title" className="text-xl font-semibold">{pendingFinalization.isRevision?"Apply revised statement?":"Ready to import?"}</h2>
        <p id="finalize-import-description" className="workspace-muted mt-2 text-sm leading-6">
          {pendingFinalization.isRevision
            ? "Apply the selected statement changes? Replacements create linked reversals before revised transactions are posted."
            : <>This will post <strong>{pendingFinalization.ready} eligible transaction{pendingFinalization.ready===1?"":"s"}</strong> to your ledger. Matching category rules will be applied; unmatched transactions will be uncategorized.</>}
        </p>
        {!pendingFinalization.isRevision&&<div className="mt-4 rounded-lg border border-[var(--workspace-line)] bg-[var(--workspace-subtle-surface)] p-4 text-sm">
          <p className="font-semibold">Rows not included in this import</p>
          <ul className="workspace-muted mt-2 space-y-1">
            <li>{pendingFinalization.possibleDuplicates} possible duplicate{pendingFinalization.possibleDuplicates===1?"":"s"} withheld</li>
            <li>{pendingFinalization.needsReview} row{pendingFinalization.needsReview===1?"":"s"} needing review</li>
            <li>{pendingFinalization.skipped} skipped</li>
          </ul>
          <p className="workspace-muted mt-2">These rows remain available in the workspace and will not be posted.</p>
        </div>}
        <div className="mt-6 flex justify-end gap-3">
          <button type="button" autoFocus={!isFinalizing} onClick={()=>setPendingFinalization(null)} disabled={isFinalizing} className="rounded-lg border border-[var(--workspace-line)] px-4 py-2 text-sm font-medium hover:bg-[var(--workspace-subtle-surface)] disabled:opacity-50">Cancel</button>
          <button type="button" onClick={()=>void confirmFinalization()} disabled={isFinalizing} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:cursor-wait disabled:opacity-60">{isFinalizing?(pendingFinalization.isRevision?"Applying…":"Importing…"):(pendingFinalization.isRevision?"Apply revised statement":"Import transactions")}</button>
        </div>
      </div>
    </div>}
  </div>;
}
