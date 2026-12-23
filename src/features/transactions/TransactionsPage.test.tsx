import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import TransactionsPage from "./TransactionsPage";

const mocks=vi.hoisted(()=>({accounts:vi.fn(),categories:vi.fn(),eligibleRefunds:vi.fn(),create:vi.fn(),list:vi.fn(),search:vi.fn(),allocations:vi.fn(),update:vi.fn(),void:vi.fn(),reverse:vi.fn(),transfer:vi.fn(),audit:vi.fn(),listAttachments:vi.fn(),addAttachment:vi.fn(),openAttachment:vi.fn(),removeAttachment:vi.fn(),confirmAction:vi.fn(),save:vi.fn(),writeFile:vi.fn()}));
vi.mock("../accounts/api/accounts",()=>({listActiveAccounts:mocks.accounts}));
vi.mock("./api/transactions",()=>({createTransaction:mocks.create,listTransactions:mocks.list,searchTransactions:mocks.search,listActiveCategories:mocks.categories,listEligibleRefunds:mocks.eligibleRefunds,updateTransaction:mocks.update,getTransactionAllocations:mocks.allocations,getTransactionAuditHistory:mocks.audit,voidTransaction:mocks.void,reverseTransaction:mocks.reverse,createTransfer:mocks.transfer,listTransactionAttachments:mocks.listAttachments,addTransactionAttachment:mocks.addAttachment,openTransactionAttachment:mocks.openAttachment,removeTransactionAttachment:mocks.removeAttachment}));
vi.mock("../../shared/confirmAction",()=>({confirmAction:mocks.confirmAction}));
vi.mock("@tauri-apps/plugin-dialog",()=>({save:mocks.save}));
vi.mock("@tauri-apps/plugin-fs",()=>({writeFile:mocks.writeFile}));

describe("TransactionsPage",()=>{
 beforeEach(()=>{vi.clearAllMocks();mocks.save.mockResolvedValue("C:\\Users\\Test\\transactions.csv");mocks.writeFile.mockResolvedValue(undefined);mocks.confirmAction.mockResolvedValue(true);vi.spyOn(window,"scrollTo").mockImplementation(()=>undefined);mocks.accounts.mockResolvedValue([{id:"a",name:"Main",currency_code:"KES"},{id:"b",name:"Savings",currency_code:"KES"}]);mocks.categories.mockImplementation((categoryType:"income"|"expense")=>Promise.resolve(categoryType==="expense"?[{id:"food",name:"Food",category_type:"expense"},{id:"home",name:"Home",category_type:"expense"}]:[]));mocks.eligibleRefunds.mockResolvedValue([{transaction_id:"original",amount_minor:1000,refundable_minor:700,occurred_at:"2026-11-01T09:00:00Z",description:"Shop"}]);mocks.list.mockResolvedValue([]);mocks.search.mockImplementation(async()=>{const items=await mocks.list();return {items,total:items.length};});mocks.create.mockResolvedValue("tx");mocks.allocations.mockResolvedValue([]);mocks.update.mockResolvedValue(undefined);mocks.void.mockResolvedValue(undefined);mocks.reverse.mockResolvedValue("reversal");mocks.transfer.mockResolvedValue("transfer");mocks.audit.mockResolvedValue([]);mocks.listAttachments.mockResolvedValue([]);mocks.addAttachment.mockResolvedValue(null);mocks.openAttachment.mockResolvedValue(undefined);mocks.removeAttachment.mockResolvedValue(undefined);});
 it("distinguishes the current page from the total transaction count",async()=>{
  mocks.search.mockResolvedValue({items:[{id:"tx",account_id:"a",transaction_type:"expense",amount_minor:1200,currency_code:"KES",occurred_at:"2026-11-06T09:00:00Z",description:"Shop",status:"posted",entry_amount_minor:-1200}],total:3});
  render(<TransactionsPage/>);
  expect(await screen.findByText("Showing 1 of 3 matching transactions in the selected account and date range")).toBeInTheDocument();
  expect(screen.getByText("Gross inflow · current page")).toBeInTheDocument();
 });
 it("filters journal results by category and uncategorized status",async()=>{
  render(<TransactionsPage/>);
  const filter=await screen.findByRole("combobox",{name:"Transaction category filter"});
  await screen.findByRole("option",{name:"Food"});
  fireEvent.change(filter,{target:{value:"food"}});
  await waitFor(()=>expect(mocks.search).toHaveBeenLastCalledWith(expect.objectContaining({categoryId:"food"})));
  fireEvent.change(filter,{target:{value:"uncategorized"}});
  await waitFor(()=>expect(mocks.search).toHaveBeenLastCalledWith(expect.objectContaining({categoryId:"uncategorized"})));
 });
 it("allows an uncategorized expense",async()=>{
  render(<TransactionsPage/>); expect(screen.queryByLabelText("Amount")).not.toBeInTheDocument(); fireEvent.click(screen.getByRole("button",{name:"New transaction"})); await screen.findByRole("option",{name:"Main (KES)"});
  fireEvent.change(screen.getAllByLabelText("Account",{selector:"select"})[0],{target:{value:"a"}});
  fireEvent.change(screen.getByLabelText("Amount",{selector:"input"}),{target:{value:"12.50"}});
  fireEvent.click(screen.getByRole("button",{name:"Save transaction"}));
  await waitFor(()=>expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({amount_minor:1250,allocations:[]})));
  expect(document.activeElement).toBe(document.getElementById("ledger-journal"));
 });
 it("saves a distinct refund linked to the selected expense",async()=>{
  render(<TransactionsPage/>);fireEvent.click(screen.getByRole("button",{name:"New transaction"}));await screen.findByRole("option",{name:"Main (KES)"});
  fireEvent.change(screen.getByLabelText("Type"),{target:{value:"refund"}});
  fireEvent.change(screen.getAllByLabelText("Account",{selector:"select"})[0],{target:{value:"a"}});
  fireEvent.change(screen.getByLabelText("Amount",{selector:"input"}),{target:{value:"5.00"}});
  fireEvent.change(await screen.findByLabelText("Refund for expense"),{target:{value:"original"}});
  fireEvent.click(screen.getByRole("button",{name:"Save transaction"}));
  await waitFor(()=>expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({transaction_type:"refund",amount_minor:500,refund_of_transaction_id:"original",allocations:[]})));
 });
 it("shows linked refund events in the original expense audit history",async()=>{
  mocks.list.mockResolvedValue([{id:"original",account_id:"a",transaction_type:"expense",amount_minor:1000,currency_code:"KES",occurred_at:"2026-11-01T09:00:00Z",description:"Shop",status:"posted",entry_amount_minor:-1000}]);
  mocks.audit.mockResolvedValue([{action:"refund_received",previous_values:null,new_values:'{"refund_transaction_id":"refund-1","amount_minor":300}',reason:null,created_at:"2026-11-02T09:00:00Z"}]);
  render(<TransactionsPage/>);
  fireEvent.click(await screen.findByRole("button",{name:"History"}));
  expect(await screen.findByText(/refund received/)).toBeInTheDocument();
  expect(screen.getByText(/refund_transaction_id/)).toBeInTheDocument();
 });
 it("requires split allocations to reconcile before submitting",async()=>{
  render(<TransactionsPage/>);fireEvent.click(screen.getByRole("button",{name:"New transaction"})); await screen.findByRole("option",{name:"Main (KES)"});
  fireEvent.change(screen.getAllByLabelText("Account",{selector:"select"})[0],{target:{value:"a"}});
  fireEvent.change(screen.getByLabelText("Amount",{selector:"input"}),{target:{value:"12.00"}});
  fireEvent.click(screen.getByRole("button",{name:"Add allocation"}));
  fireEvent.change(screen.getByLabelText("Allocation category"),{target:{value:"food"}});
  fireEvent.change(screen.getByLabelText("Allocation amount"),{target:{value:"10.00"}});
  fireEvent.click(screen.getByRole("button",{name:"Save transaction"}));
  expect(await screen.findByRole("alert")).toHaveTextContent("add up to the full amount");
  expect(mocks.create).not.toHaveBeenCalled();
 });
 it("loads and saves an eligible transaction edit",async()=>{
  mocks.list.mockResolvedValue([{id:"tx",account_id:"a",transaction_type:"expense",amount_minor:1200,currency_code:"KES",occurred_at:"2026-11-06T09:00:00Z",description:"Shop",status:"posted",entry_amount_minor:-1200}]);
  render(<TransactionsPage/>); fireEvent.click(await screen.findByRole("button",{name:"Edit"}));
  expect(await screen.findByRole("button",{name:"Update transaction"})).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Amount",{selector:"input"}),{target:{value:"15.00"}});
  fireEvent.click(screen.getByRole("button",{name:"Update transaction"}));
  await waitFor(()=>expect(mocks.update).toHaveBeenCalledWith("tx",expect.objectContaining({amount_minor:1500})));
 });
 it("requires a reason and confirmation before voiding",async()=>{
  mocks.list.mockResolvedValue([{id:"tx",account_id:"a",transaction_type:"expense",amount_minor:1200,currency_code:"KES",occurred_at:"2026-11-06T09:00:00Z",description:"Shop",status:"posted",entry_amount_minor:-1200}]);
  vi.spyOn(window,"prompt").mockReturnValue("Duplicate entry");
  render(<TransactionsPage/>); fireEvent.click(await screen.findByRole("button",{name:"Void"}));
  await waitFor(()=>expect(mocks.void).toHaveBeenCalledWith("tx","Duplicate entry"));
 });
 it("asks for confirmation before creating a reversal",async()=>{
  mocks.list.mockResolvedValue([{id:"tx",account_id:"a",transaction_type:"expense",amount_minor:1200,currency_code:"KES",occurred_at:"2026-11-06T09:00:00Z",description:"Shop",status:"posted",entry_amount_minor:-1200}]);
  vi.spyOn(window,"confirm").mockReturnValue(true);
  render(<TransactionsPage/>); fireEvent.click(await screen.findByRole("button",{name:"Reverse"}));
  await waitFor(()=>expect(mocks.reverse).toHaveBeenCalledWith("tx"));
 });
 it("adds, opens and removes a transaction document and reports missing files",async()=>{
  const transaction={id:"tx",account_id:"a",transaction_type:"expense" as const,amount_minor:1200,currency_code:"KES",occurred_at:"2026-11-06T09:00:00Z",description:"Shop",status:"posted",entry_amount_minor:-1200};
  const attachment={id:"doc-1",transaction_id:"tx",original_name:"receipt.png",media_type:"image/png",size_bytes:2048,sha256:"a".repeat(64),created_at:"2026-11-06T09:01:00Z",missing:false,damaged:false};
  mocks.list.mockResolvedValue([transaction]);
  mocks.addAttachment.mockResolvedValue(attachment);
  mocks.listAttachments.mockResolvedValueOnce([]).mockResolvedValueOnce([attachment]).mockResolvedValueOnce([{...attachment,missing:true}]);
  render(<TransactionsPage/>);
  fireEvent.click(await screen.findByRole("button",{name:"Documents"}));
  expect(await screen.findByText("No documents attached.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:"Attach PDF, JPEG or PNG"}));
  expect(await screen.findByText("receipt.png")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:"Open"}));
  await waitFor(()=>expect(mocks.openAttachment).toHaveBeenCalledWith("doc-1"));
  fireEvent.click(screen.getByRole("button",{name:"Remove"}));
  await waitFor(()=>expect(mocks.removeAttachment).toHaveBeenCalledWith("doc-1"));
  expect(await screen.findByText("File missing or inaccessible")).toBeInTheDocument();
 });
 it("does not reverse a transaction when the user declines",async()=>{
  mocks.list.mockResolvedValue([{id:"tx",account_id:"a",transaction_type:"expense",amount_minor:1200,currency_code:"KES",occurred_at:"2026-11-06T09:00:00Z",description:"Shop",status:"posted",entry_amount_minor:-1200}]);
  mocks.confirmAction.mockResolvedValue(false);
  render(<TransactionsPage/>); fireEvent.click(await screen.findByRole("button",{name:"Reverse"}));
  await waitFor(()=>expect(mocks.confirmAction).toHaveBeenCalled());
  expect(mocks.reverse).not.toHaveBeenCalled();
 });
 it("offers transfers in the transaction form and hides transfer-only fields for other types",async()=>{
  render(<TransactionsPage/>);
  expect(screen.queryByLabelText("From account")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:"New transaction"}));
  expect(screen.queryByRole("heading",{name:"Transfer between accounts"})).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Type"),{target:{value:"transfer"}});
  await screen.findAllByRole("option",{name:"Savings"});
  fireEvent.change(screen.getByLabelText("From account"),{target:{value:"a"}});
  fireEvent.change(screen.getByLabelText("To account"),{target:{value:"b"}});
  fireEvent.change(screen.getByLabelText("Transfer amount"),{target:{value:"20.00"}});
  fireEvent.change(screen.getByLabelText("Transfer fee"),{target:{value:"1.50"}});
  fireEvent.click(screen.getByRole("button",{name:"Save transfer"}));
  await waitFor(()=>expect(mocks.transfer).toHaveBeenCalledWith(expect.objectContaining({from_account_id:"a",to_account_id:"b",amount_minor:2000,fee_minor:150})));
  fireEvent.change(screen.getByLabelText("Type"),{target:{value:"expense"}});
  expect(screen.queryByLabelText("From account")).not.toBeInTheDocument();
  expect(screen.getAllByLabelText(/^Account$/).length).toBeGreaterThan(0);
 });
 it("exports the filtered journal rows as CSV",async()=>{
  mocks.list.mockResolvedValue([{id:"tx",account_id:"a",transaction_type:"expense",amount_minor:1200,currency_code:"KES",occurred_at:"2026-11-06T09:00:00Z",description:"Shop",status:"posted",entry_amount_minor:-1200}]);
  render(<TransactionsPage/>);
  const exportButton=await screen.findByRole("button",{name:/Export filtered CSV/});
  await waitFor(()=>expect(exportButton).toBeEnabled());
  fireEvent.click(exportButton);
  await waitFor(()=>expect(mocks.writeFile).toHaveBeenCalled());
  expect(String(mocks.writeFile.mock.calls[0][0])).toMatch(/transactions\.csv$/);
  expect(new TextDecoder().decode(mocks.writeFile.mock.calls[0][1])).toContain('"Shop"');
 });
});
