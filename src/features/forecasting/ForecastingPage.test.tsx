import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ForecastingPage from "./ForecastingPage";
vi.setConfig({ testTimeout: 15000 });

const invoke=vi.fn();
const saveMocks = vi.hoisted(() => ({ save: vi.fn(), writeFile: vi.fn() }));
vi.mock("@tauri-apps/api/core",()=>({invoke:(...args:unknown[])=>invoke(...args)}));
vi.mock("@tauri-apps/plugin-dialog",()=>({save:saveMocks.save}));
vi.mock("@tauri-apps/plugin-fs",()=>({writeFile:saveMocks.writeFile}));

const assumptions={history_start:"2026-04-01",history_end:"2026-09-30",active_months_with_activity:5,average_income_minor:100000,average_non_subscription_expense_minor:40000,normalized_active_subscription_minor:10000,average_savings_contribution_minor:5000,starting_balance_minor:300000};
const forecast={id:"forecast-1",generated_at:"2026-11-07T10:00:00Z",currency_code:"KES",period_months:1,confidence:"moderate",assumptions,limitations:["Seasonality is not modeled."],periods:[{month_start:"2020-01-01",predicted_income_minor:100000,predicted_expense_minor:50000,predicted_subscription_minor:10000,predicted_savings_minor:5000,predicted_ending_balance_minor:350000,planned_income_minor:null,planned_expense_minor:50000,planned_savings_minor:5000,evaluation:null}]};

describe("ForecastingPage",()=>{
  beforeEach(()=>{invoke.mockReset();saveMocks.save.mockReset().mockResolvedValue("C:\\Users\\Test\\scenario.csv");saveMocks.writeFile.mockReset().mockResolvedValue(undefined);invoke.mockImplementation((command:string,args?:{categoryType?:string})=>command==="list_forecasts"?Promise.resolve([forecast]):command==="get_forecast_schedule"?Promise.resolve({enabled:false,currency_code:"KES",period_months:3}):command==="set_forecast_schedule"?Promise.resolve(true):command==="list_active_accounts"?Promise.resolve([{id:"cash",name:"Cash",account_type:"cash",currency_code:"KES",institution_name:null,notes:null,created_at:"",updated_at:"",archived_at:null}]):command==="list_active_categories"?Promise.resolve(args?.categoryType==="income"?[{id:"salary",name:"Salary",category_type:"income"}]:[{id:"food",name:"Food",category_type:"expense"}]):Promise.resolve("new-snapshot"));});
  it("generates snapshots from user choices and evaluates completed periods",async()=>{
    render(<ForecastingPage/>);
    expect(screen.queryByText("Local deterministic estimate")).not.toBeInTheDocument();
    expect(await screen.findByText("KES · 1-month outlook")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Try a monthly change" })).toBeInTheDocument();
    expect(screen.getByText(/The change repeats each month of this outlook/)).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /Actual and projected balance with monthly flows/ })).toBeInTheDocument();
    expect(screen.getByRole("table", { name: /Actual history and deterministic forecast values/ })).toHaveTextContent("Jan 20");
    expect(screen.getByText(/history coverage: moderate/i)).toBeInTheDocument();
    expect(screen.getByText(/Seasonality is not modeled/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "6 mo" }));
    fireEvent.click(screen.getAllByRole("button",{name:"Generate forecast"})[0]);
    await waitFor(()=>expect(invoke).toHaveBeenCalledWith("generate_forecast",{request:{currency_code:"KES",period_months:6}}));
    const evaluateButton=await screen.findByRole("button",{name:"Evaluate"});
    fireEvent.click(evaluateButton);
    await waitFor(()=>expect(invoke).toHaveBeenCalledWith("evaluate_forecast",{snapshotId:"forecast-1",monthStart:"2020-01-01"}));
  });
  it("saves opt-in monthly forecast generation settings",async()=>{
    render(<ForecastingPage/>);
    fireEvent.click(screen.getByRole("checkbox",{name:/Generate monthly/}));
    fireEvent.click(screen.getByRole("button", { name: "6 mo" }));
    fireEvent.click(screen.getByRole("button",{name:"Save schedule"}));
    await waitFor(()=>expect(invoke).toHaveBeenCalledWith("set_forecast_schedule",{schedule:{enabled:true,currency_code:"KES",period_months:6}}));
  });
  it("promotes a forecast to a categorized budget template without posting transactions",async()=>{
    render(<ForecastingPage/>);
    await waitFor(()=>expect(screen.getByLabelText("Forecast income category")).toHaveValue("salary"));
    await waitFor(()=>expect(screen.getByLabelText("Forecast expense category")).toHaveValue("food"));
    fireEvent.click(await screen.findByRole("button",{name:"Promote to budget plan"}));
    await waitFor(()=>expect(invoke).toHaveBeenCalledWith("create_budget_template",{request:{name:"Forecast 2026-11-07",currency_code:"KES",items:[{item_type:"income",category_id:"salary",label:"Forecast monthly income",amount_minor:100000},{item_type:"expense",category_id:"food",label:"Forecast monthly expenses",amount_minor:50000},{item_type:"savings",category_id:null,label:"Forecast monthly savings",amount_minor:5000}]}}));
    expect(await screen.findByRole("status")).toHaveTextContent(/does not change transactions or existing monthly budgets/);
    expect(invoke).not.toHaveBeenCalledWith("create_transaction",expect.anything());
  });
  it("exports the current scenario assumptions and projected periods",async()=>{
    render(<ForecastingPage/>);
    fireEvent.click(await screen.findByRole("button",{name:"Export simulation audit"}));
    await waitFor(()=>expect(saveMocks.save).toHaveBeenCalledWith(expect.objectContaining({filters:[{name:"CSV spreadsheet",extensions:["csv"]}]})));
    await waitFor(()=>expect(saveMocks.writeFile).toHaveBeenCalled());
    expect(String(saveMocks.writeFile.mock.calls[0][0])).toMatch(/scenario\.csv$/);
    const csv = new TextDecoder().decode(saveMocks.writeFile.mock.calls[0][1]);
    expect(csv).toContain("income_change_percent");
    // Expenses already include subscriptions, so the exported figure must not add them a second time.
    expect(csv).toContain(',"100000","50000","350000",');
    expect(csv).not.toContain(',"60000",');
  });
  it("leads with a plain-language verdict that does not deduct savings goals from the balance",async()=>{
    render(<ForecastingPage/>);
    const summary=await screen.findByRole("region",{name:"Forecast summary"});
    expect(summary).toHaveTextContent(/Your balance grows by about KES 500\.00 a month, reaching KES 3,500\.00/);
    expect(summary).toHaveTextContent("Lowest balance");
    expect(summary).toHaveTextContent(/History coverage: moderate \(5 of 6 months with activity\)/);
  });
  it("labels the verdict when what-if changes are applied",async()=>{
    render(<ForecastingPage/>);
    await screen.findByRole("region",{name:"Forecast summary"});
    fireEvent.change(screen.getByLabelText("Monthly income change"),{target:{value:"-40"}});
    fireEvent.change(screen.getByLabelText("Monthly expenses change"),{target:{value:"30"}});
    expect(screen.getByRole("region",{name:"Forecast summary"})).toHaveTextContent(/Including your what-if changes/);
  });
  it("calculates a monthly adjustment for a selected ending-balance target",async()=>{
    render(<ForecastingPage/>);
    await screen.findByRole("region",{name:"Forecast summary"});
    fireEvent.change(screen.getByLabelText("Scenario type"),{target:{value:"target"}});
    fireEvent.change(screen.getByLabelText("Target ending balance"),{target:{value:"4000"}});
    expect(screen.getByText(/500\.00 per month reaches approximately KES 4,000\.00 by 2020-01/)).toBeInTheDocument();
    expect(screen.getByText("With these changes").nextElementSibling).toHaveTextContent("KES 4,000.00");
  });
  it("allows browsing an older snapshot alongside the latest forecast",async()=>{
    const latest = { ...forecast, id:"forecast-2", generated_at:"2026-12-07T10:00:00Z", periods:[{...forecast.periods[0], predicted_ending_balance_minor:400000}] };
    invoke.mockImplementation((command:string,args?:{categoryType?:string})=>command==="list_forecasts"?Promise.resolve([latest,forecast]):command==="get_forecast_schedule"?Promise.resolve({enabled:false,currency_code:"KES",period_months:3}):command==="list_active_accounts"?Promise.resolve([{id:"cash",name:"Cash",account_type:"cash",currency_code:"KES",institution_name:null,notes:null,created_at:"",updated_at:"",archived_at:null}]):command==="list_active_categories"?Promise.resolve(args?.categoryType==="income"?[{id:"salary",name:"Salary",category_type:"income"}]:[{id:"food",name:"Food",category_type:"expense"}]):Promise.resolve("new-snapshot"));
    render(<ForecastingPage/>);
    await screen.findByRole("region",{name:"Forecast summary"});
    fireEvent.change(screen.getByLabelText("Saved forecast snapshot"),{target:{value:"forecast-1"}});
    expect(screen.getByRole("region",{name:"Forecast snapshot comparison"})).toHaveTextContent("Snapshot comparison");
    expect(screen.getByRole("region",{name:"Forecast snapshot comparison"})).toHaveTextContent("KES 3,500.00");
    expect(screen.getByRole("region",{name:"Forecast snapshot comparison"})).toHaveTextContent("KES 4,000.00");
  });
  it("shows loading before the empty state when no snapshots exist",async()=>{
    let resolveForecasts!: (value: typeof forecast[]) => void;
    invoke.mockImplementation((command:string)=>command==="list_forecasts"?new Promise((resolve) => { resolveForecasts = resolve; }):command==="get_forecast_schedule"?Promise.resolve({enabled:false,currency_code:"KES",period_months:3}):Promise.resolve([]));
    render(<ForecastingPage/>);
    expect(screen.getByText("Loading saved forecasts…")).toBeInTheDocument();
    resolveForecasts([]);
    expect(await screen.findByText(/No forecast snapshots yet/)).toBeInTheDocument();
    expect(screen.queryByText("Loading saved forecasts…")).not.toBeInTheDocument();
  });
});
