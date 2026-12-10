import { Fragment, useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";

import {
  BriefcaseBusiness,
  IndianRupee,
  Trophy,
  Clock3,
  AlertTriangle,
  Users,
  Download,
  Search,
  X,
  Target,
  TrendingUp,
  Timer,
  Layers,
  BarChart3,
  CalendarDays,
} from "lucide-react";

import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  PieChart,
  Pie,
  Cell,
  Legend,
  LabelList,
} from "recharts";

import KPI from "../components/dashboard/KPI";
import ChartCard from "../components/dashboard/ChartCard";
import SectionHeader from "../components/dashboard/SectionHeader";
import ExcelExportButton from "../components/dashboard/ExcelExportButton";
import { registerDashboardExport } from "../components/dashboard/exportRegistry";
import {
  getOpportunityValue,
  getOpportunityValueCrores,
} from "../calculations/valueUtils";

/* =========================================================
   BASIC HELPERS
========================================================= */

function text(value) {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

function number(value) {
  if (
    value === null ||
    value === undefined ||
    value === ""
  ) {
    return 0;
  }

  const cleaned = String(value)
    .replace(/₹/g, "")
    .replace(/,/g, "")
    .replace(/%/g, "")
    .trim();

  const result = Number(cleaned);

  return Number.isFinite(result) ? result : 0;
}

/* =========================================================
   VALUE FORMATTING
========================================================= */

function getCurrencySymbol(currency = "INR") {
  const symbols = {
    INR: "₹",
    USD: "$",
    EUR: "€",
  };

  return symbols[currency] || currency;
}

function formatValue(
  value,
  currency = "INR",
  display = "Crores"
) {
  const amount = number(value);
  const symbol = getCurrencySymbol(currency);

  if (display === "Raw") {
    return `${symbol}${amount.toLocaleString("en-IN", {
      maximumFractionDigits: 0,
    })}`;
  }

  if (display === "Lakhs") {
    return `${symbol}${(
      amount / 100000
    ).toFixed(2)} L`;
  }

  return `${symbol}${(
    amount / 10000000
  ).toFixed(2)} Cr`;
}

function formatChartValue(
  value,
  currency = "INR",
  display = "Crores"
) {
  const amount = number(value);
  const symbol = getCurrencySymbol(currency);
  return `${symbol}${amount.toFixed(1)} Cr`;
}

/* =========================================================
   CONDITIONAL TABLE FORMATTING
   Lower values are shown with stronger red; higher values
   progressively fade to a very light red. Zero stays neutral.
========================================================= */

function getHeatCellStyle(value, minValue, maxValue) {
  const numeric = Number(value) || 0;
  if (numeric <= 0 || maxValue <= minValue) {
    return {};
  }

  const ratio = Math.max(0, Math.min(1, (numeric - minValue) / (maxValue - minValue)));

  // Low = stronger red (#fca5a5), high = very light red (#fff1f2).
  const low = [252, 165, 165];
  const high = [255, 241, 242];
  const rgb = low.map((channel, index) =>
    Math.round(channel + (high[index] - channel) * ratio)
  );

  return {
    backgroundColor: `rgb(${rgb.join(', ')})`,
    transition: 'background-color 180ms ease',
  };
}

function getColumnExtremes(items, accessor) {
  const values = items
    .map(accessor)
    .map((value) => Number(value) || 0)
    .filter((value) => value > 0);

  if (!values.length) return { min: 0, max: 0 };
  return { min: Math.min(...values), max: Math.max(...values) };
}

/* Opportunity value calculations are imported from valueUtils.
   Keep one shared implementation for INR totals and Crores charts. */


/* =========================================================
   AGE
========================================================= */

function getAge(row) {
  const age = number(row["Age"]);

  if (
    age >= 0 &&
    row["Age"] !== null &&
    row["Age"] !== ""
  ) {
    return age;
  }

  const created = row["Opportunity Created Date"];

  if (created) {
    const date = new Date(created);

    if (!Number.isNaN(date.getTime())) {
      return Math.max(
        0,
        Math.floor(
          (Date.now() - date.getTime()) /
            (1000 * 60 * 60 * 24)
        )
      );
    }
  }

  return 0;
}

function getAgeBucket(
  age,
  warning = 60,
  critical = 90
) {
  if (age < warning) {
    return `<${warning} days`;
  }

  if (age < critical) {
    return `${warning}–${critical} days`;
  }

  return `>${critical} days`;
}

/* =========================================================
   DIMENSIONS
========================================================= */

function getOutcome(row) {
  const stage = text(row["Opportunity Stage"]).toLowerCase().replace(/\s+/g, " ").trim();

  if (["won", "onboarded", "1st invoice", "agreement", "loi received"].includes(stage)) {
    return "Won";
  }
  if (stage === "lost") return "Lost";
  if (stage === "hold") return "Hold";
  return "Active/In Pipeline";
}

function getStage(row) {
  const rawStage = text(row["Opportunity Stage"]);
  if (!rawStage) return "Unknown";

  // Canonical presentation labels used everywhere in the dashboard.
  // IMPORTANT: getOutcome() intentionally reads the raw Opportunity Stage
  // so these display/grouping changes never alter the Outcome Bucket logic.
  const normalized = rawStage.toLowerCase().replace(/\s+/g, " ").trim();

  if (normalized === "negotiation") return "Negotiation";
  if (normalized === "solution design" || normalized === "proposal wip") return "Solutions design";
  if (normalized === "rfq receipt") return "Proposal Received";
  if (normalized === "rfq submission") return "Proposal submission";

  return rawStage;
}

function getOwner(row) {
  return text(row["Assigned To"]) || "Unassigned";
}

function getIndustry(row) {
  return text(row["Industry"]) || "Unknown";
}

function getPCSVertical(row) {
  return (
    text(row["PCS Vertical"]) ||
    text(row["PCS  Vertical"]) ||
    text(row["PCS_Vertical"]) ||
    "Unknown"
  );
}

function parseDate(value) {
  if (value === null || value === undefined || value === "") {
    return null;
  }

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }

  if (typeof value === "number" && value > 20000 && value < 60000) {
    const date = new Date(Date.UTC(1899, 11, 30) + value * 86400000);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  const raw = String(value).replace(/^\uFEFF/, "").trim();
  if (!raw) return null;

  const isoMatch = raw.match(
    /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/
  );

  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]) - 1;
    const day = Number(isoMatch[3]);
    const hours = Number(isoMatch[4] || 0);
    const minutes = Number(isoMatch[5] || 0);
    const seconds = Number(isoMatch[6] || 0);

    const date = new Date(year, month, day, hours, minutes, seconds);

    if (
      date.getFullYear() === year &&
      date.getMonth() === month &&
      date.getDate() === day
    ) {
      return date;
    }
  }

  const dmyMatch = raw.match(
    /^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/
  );

  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]) - 1;
    const year = Number(dmyMatch[3]);
    const hours = Number(dmyMatch[4] || 0);
    const minutes = Number(dmyMatch[5] || 0);
    const seconds = Number(dmyMatch[6] || 0);

    const date = new Date(year, month, day, hours, minutes, seconds);

    if (
      date.getFullYear() === year &&
      date.getMonth() === month &&
      date.getDate() === day
    ) {
      return date;
    }
  }

  const monthTextMatch = raw.match(
    /^(\d{1,2})[-\s]([A-Za-z]{3,})[-\s](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/
  );

  if (monthTextMatch) {
    const months = {
      jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
      jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
    };

    const day = Number(monthTextMatch[1]);
    const month = months[monthTextMatch[2].slice(0, 3).toLowerCase()];
    const year = Number(monthTextMatch[3]);

    if (month !== undefined) {
      const date = new Date(
        year,
        month,
        day,
        Number(monthTextMatch[4] || 0),
        Number(monthTextMatch[5] || 0),
        Number(monthTextMatch[6] || 0)
      );

      if (
        date.getFullYear() === year &&
        date.getMonth() === month &&
        date.getDate() === day
      ) {
        return date;
      }
    }
  }

  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
}

function getCreatedDate(row) {
  return parseDate(row["Opportunity Created Date"]);
}

function getISOWeekInfo(date) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const year = d.getUTCFullYear();
  const yearStart = new Date(Date.UTC(year, 0, 1));
  const week = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
  return { year, week };
}

function getMonthInfo(row) {
  const date = getCreatedDate(row);
  if (!date) return { label: "Unknown", key: -1 };
  return {
    label: date.toLocaleString("en-US", { month: "short", year: "numeric" }),
    key: date.getFullYear() * 100 + date.getMonth(),
  };
}

function getWeekInfo(row) {
  const date = getCreatedDate(row);
  if (!date) return { label: "Unknown", key: -1 };

  // Week numbering is within the calendar month so filters read naturally
  // as "Week 1 Mar 2026", "Week 2 Mar 2026", etc.
  const weekOfMonth = Math.ceil(date.getDate() / 7);
  const month = date.toLocaleString("en-US", { month: "short" });
  const year = date.getFullYear();
  const key = year * 10000 + date.getMonth() * 10 + weekOfMonth;

  return {
    label: `Week ${weekOfMonth} ${month} ${year}`,
    key,
  };
}

function getYearInfo(row) {
  const date = getCreatedDate(row);
  if (!date) return { label: "Unknown", key: -1 };
  return { label: String(date.getFullYear()), key: date.getFullYear() };
}

function getFiscalQuarterInfo(row) {
  const date = getCreatedDate(row);
  if (!date) return { label: "Unknown", key: -1 };
  const month = date.getMonth();
  const year = date.getFullYear();
  const quarter = month >= 3 ? Math.floor((month - 3) / 3) + 1 : 4;
  const fiscalYear = month >= 3 ? year : year - 1;
  return { label: `Q${quarter} ${fiscalYear}`, key: fiscalYear * 10 + quarter };
}

function getRegion(row) {
  const raw = text(row["Customer Service required region"] || row["PCS User Region"]).toLowerCase();
  if (!raw) return "Unknown";

  const normalized = raw.replace(/&/g, " and ").replace(/[,/;|]+/g, " ").replace(/[-]+/g, " ");
  const panIndia = /\bpan\s*india\b|all\s*(india|regions)|across\s*india|india\s*wide|nationwide/.test(normalized);
  if (panIndia) return "Pan India";

  const directions = {
    North: /\bnorth(?:ern)?\b|delhi|punjab|haryana|himachal|uttarakhand|jammu|kashmir|uttar\s*pradesh|chandigarh/,
    South: /\bsouth(?:ern)?\b|tamil\s*nadu|kerala|karnataka|telangana|andhra|chennai|bangalore|bengaluru|hyderabad|coimbatore|kochi|madurai/,
    East: /\beast(?:ern)?\b|west\s*bengal|odisha|orissa|bihar|jharkhand|assam|sikkim|meghalaya|tripura|manipur|nagaland|mizoram|arunachal/,
    West: /\bwest(?:ern)?\b|gujarat|maharashtra|goa|madhya\s*pradesh|chhattisgarh|mumbai|pune|ahmedabad|surat|vadodara/,
  };

  const matched = Object.entries(directions)
    .filter(([, regex]) => regex.test(normalized))
    .map(([name]) => name);

  if (matched.length === 0) return "Unknown";
  if (matched.length === 4) return "Pan India";
  if (matched.length === 1) return matched[0];
  return "Multiple Locations";
}

function getUpdatedTime(row) {
  return text(row["Updated Time"] || row["Updated time"] || row["updated_time"]);
}

function getLatestUpdatedTime(rows) {
  const candidates = rows
    .map((row) => ({ raw: getUpdatedTime(row), date: parseDate(getUpdatedTime(row)) }))
    .filter((item) => item.raw);

  if (!candidates.length) return "—";
  const dated = candidates.filter((item) => item.date);
  if (!dated.length) return candidates[0].raw;
  return dated.sort((a, b) => b.date.getTime() - a.date.getTime())[0].raw;
}

function getMonth(row) {
  return getMonthInfo(row).label;
}

function getWeek(row) {
  return getWeekInfo(row).label;
}

/* =========================================================
   DATA AGGREGATION
========================================================= */

function aggregateBy(
  rows,
  dimensionGetter
) {
  const map = {};

  rows.forEach((row) => {
    const key =
      dimensionGetter(row) || "Unknown";

    if (!map[key]) {
      map[key] = {
        name: key,
        opportunities: 0,
        value: 0,
        won: 0,
        lost: 0,
        active: 0,
        hold: 0,
        wonValue: 0,
        lostValue: 0,
        activeValue: 0,
        holdValue: 0,
      };
    }

    const value = getOpportunityValueCrores(row);
    const outcome =
      getOutcome(row).toLowerCase();

    map[key].opportunities += 1;
    map[key].value += value;

    if (outcome.includes("won")) {
      map[key].won += 1;
      map[key].wonValue += value;
    } else if (outcome.includes("lost")) {
      map[key].lost += 1;
      map[key].lostValue += value;
    } else if (outcome.includes("hold")) {
      map[key].hold += 1;
      map[key].holdValue += value;
    } else if (outcome.includes("active")) {
      map[key].active += 1;
      map[key].activeValue += value;
    }
  });

  return Object.values(map);
}

function sortByValue(data) {
  return [...data].sort(
    (a, b) => b.value - a.value
  );
}

/* =========================================================
   CHART TOOLTIP
========================================================= */

function ChartTooltip({
  active,
  payload,
  label,
  currency = "INR",
  valueDisplay = "Crores",
}) {
  if (
    !active ||
    !payload ||
    !payload.length
  ) {
    return null;
  }

  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-xl px-4 py-3">
      <p className="text-xs text-slate-400 mb-2">
        {label}
      </p>

      {payload.map((item, index) => {
        const isValue =
          item.name
            ?.toLowerCase()
            .includes("value") ||
          item.name
            ?.toLowerCase()
            .includes("pipeline") ||
          item.name
            ?.toLowerCase()
            .includes("won value") ||
          item.name
            ?.toLowerCase()
            .includes("lost value") ||
          item.name
            ?.toLowerCase()
            .includes("active value");

        return (
          <p
            key={index}
            className="text-sm font-semibold text-slate-800"
          >
            {item.name}:{" "}
            {isValue
              ? formatChartValue(
                  item.value,
                  currency,
                  valueDisplay
                )
              : number(
                    item.value
                  ).toLocaleString("en-IN")}
          </p>
        );
      })}
    </div>
  );
}

/* =========================================================
   BAR LABEL
========================================================= */

function getLabelBox({ x, y, width, height, viewBox }) {
  const box = viewBox || {};
  return {
    x: Number.isFinite(Number(box.x)) ? Number(box.x) : Number(x) || 0,
    y: Number.isFinite(Number(box.y)) ? Number(box.y) : Number(y) || 0,
    width: Number.isFinite(Number(box.width)) ? Number(box.width) : Number(width) || 0,
    height: Number.isFinite(Number(box.height)) ? Number(box.height) : Number(height) || 0,
  };
}

function ValueLabel({
  x,
  y,
  width,
  height,
  value,
  currency,
  display,
  viewBox,
}) {
  if (
    value === undefined ||
    value === null ||
    value === 0
  ) {
    return null;
  }

  const box = getLabelBox({ x, y, width, height, viewBox });

  return (
    <text
      x={box.x + box.width / 2}
      y={box.y - 10}
      textAnchor="middle"
      dominantBaseline="auto"
      fill="#334155"
      fontSize={12}
      fontWeight={600}
    >
      {formatChartValue(value, currency, display)}
    </text>
  );
}

function CountLabel({
  x,
  y,
  width,
  height,
  value,
  viewBox,
}) {
  if (
    value === undefined ||
    value === null
  ) {
    return null;
  }

  const box = getLabelBox({ x, y, width, height, viewBox });

  return (
    <text
      x={box.x + box.width / 2}
      y={box.y - 10}
      textAnchor="middle"
      dominantBaseline="auto"
      fill="#334155"
      fontSize={12}
      fontWeight={600}
    >
      {Number(value).toLocaleString("en-IN")}
    </text>
  );
}

function HorizontalValueLabel({
  x,
  y,
  width,
  height,
  value,
  currency,
  display,
  viewBox,
}) {
  if (
    value === undefined ||
    value === null ||
    value === 0
  ) {
    return null;
  }

  const box = getLabelBox({ x, y, width, height, viewBox });

  return (
    <text
      x={box.x + box.width + 8}
      y={box.y + box.height / 2}
      textAnchor="start"
      dominantBaseline="middle"
      fill="#334155"
      fontSize={10}
      fontWeight={600}
    >
      {formatChartValue(value, currency, display)}
    </text>
  );
}

function HorizontalCountLabel({
  x,
  y,
  width,
  height,
  value,
  viewBox,
}) {
  if (
    value === undefined ||
    value === null
  ) {
    return null;
  }

  const box = getLabelBox({ x, y, width, height, viewBox });

  return (
    <text
      x={box.x + box.width + 8}
      y={box.y + box.height / 2}
      textAnchor="start"
      dominantBaseline="middle"
      fill="#334155"
      fontSize={10}
      fontWeight={600}
    >
      {Number(value).toLocaleString("en-IN")}
    </text>
  );
}

function DurationLabel({ x, y, width, height, value, decimals = 0, viewBox }) {
  if (value === undefined || value === null) return null;

  const box = getLabelBox({ x, y, width, height, viewBox });

  return (
    <text
      x={box.x + box.width / 2}
      y={box.y - 10}
      textAnchor="middle"
      dominantBaseline="auto"
      fill="#64748b"
      fontSize={10}
      fontWeight={600}
    >
      {`${Number(value).toFixed(decimals)}d`}
    </text>
  );
}

function PieCountLabel({
  cx,
  cy,
  midAngle,
  innerRadius,
  outerRadius,
  value,
}) {
  if (!value) return null;

  const RADIAN = Math.PI / 180;
  const radius =
    innerRadius +
    (outerRadius - innerRadius) * 0.58;
  const x =
    cx + Math.cos(-midAngle * RADIAN) * radius;
  const y =
    cy + Math.sin(-midAngle * RADIAN) * radius;

  return (
    <text
      x={x}
      y={y}
      textAnchor="middle"
      dominantBaseline="central"
      fill="#ffffff"
      fontSize={11}
      fontWeight={700}
    >
      {Number(value).toLocaleString("en-IN")}
    </text>
  );
}

/* =========================================================
   CSV EXPORT
========================================================= */

function downloadCSV(
  rows,
  fileName = "opportunities.csv"
) {
  if (!rows.length) return;

  const headers = Object.keys(rows[0]);

  const escapeCSV = (value) => {
    const stringValue =
      value === null ||
      value === undefined
        ? ""
        : String(value);

    return `"${stringValue.replace(
      /"/g,
      '""'
    )}"`;
  };

  const csv = [
    headers.map(escapeCSV).join(","),
    ...rows.map((row) =>
      headers
        .map((header) =>
          escapeCSV(row[header])
        )
        .join(",")
    ),
  ].join("\n");

  const blob = new Blob(
    [csv],
    {
      type: "text/csv;charset=utf-8;",
    }
  );

  const url =
    URL.createObjectURL(blob);

  const link =
    document.createElement("a");

  link.href = url;
  link.download = fileName;

  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  URL.revokeObjectURL(url);
}

function MultiSelectFilter({ label, options, selected, onChange, open, setOpen }) {
  useEffect(() => {
    if (open !== label) return;

    const handleOutsideClick = (event) => {
      const target = event.target;
      if (!target?.closest?.(`[data-filter="${label}"]`)) {
        setOpen(null);
      }
    };

    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [open, label, setOpen]);

  const toggle = (value) => {
    if (selected.includes(value)) onChange(selected.filter((item) => item !== value));
    else onChange([...selected, value]);
  };

  const summary = selected.length === 0 ? `All ${label}` : `${selected.length} selected`;

  return (
    <div className="relative min-w-[150px]" data-filter={label}>
      <button
        type="button"
        onClick={() => setOpen(open === label ? null : label)}
        className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border border-slate-200 text-sm bg-white text-slate-600"
      >
        <span className="truncate">{summary}</span>
        <span className="text-slate-400">⌄</span>
      </button>

      {open === label && (
        <div className="absolute z-50 mt-2 w-[240px] max-h-[300px] overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl p-2">
          <button
            type="button"
            onClick={() => onChange([])}
            className="w-full text-left px-3 py-2 rounded-lg text-xs font-semibold text-indigo-600 hover:bg-indigo-50"
          >
            Clear selection / All
          </button>
          {options.map((option) => (
            <label key={option} className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-slate-50 cursor-pointer text-sm text-slate-600">
              <input
                type="checkbox"
                checked={selected.includes(option)}
                onChange={() => toggle(option)}
                className="accent-indigo-600"
              />
              <span className="truncate">{option}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

/* =========================================================
   FIXED-VIEW CHART SLIDER
   Keeps the chart size fixed and moves a window across the
   full dataset instead of shrinking the chart into a Brush.
========================================================= */

function ChartRangeSlider({
  data = [],
  startIndex = 0,
  endIndex = 0,
  onChange,
  minVisible = 1,
}) {
  const maxIndex = Math.max(0, data.length - 1);
  const safeStart = Math.max(0, Math.min(startIndex, maxIndex));
  const safeEnd = Math.max(safeStart, Math.min(endIndex, maxIndex));

  if (data.length <= 1) return null;

  const left = (safeStart / maxIndex) * 100;
  const right = (safeEnd / maxIndex) * 100;
  const selectedWidth = Math.max(1.5, right - left);

  const setStart = (next) => {
    const value = Math.max(0, Math.min(Number(next), safeEnd - (minVisible - 1)));
    onChange(value, safeEnd);
  };

  const setEnd = (next) => {
    const value = Math.min(maxIndex, Math.max(Number(next), safeStart + (minVisible - 1)));
    onChange(safeStart, value);
  };

  return (
    <div className="mt-4 px-1 select-none">
      <div className="flex items-center justify-between mb-2">
        <span className="text-[11px] font-medium text-slate-400">
          {data[safeStart]?.name || ""}
        </span>
        <span className="px-2.5 py-1 rounded-full bg-slate-50 border border-slate-200 text-[11px] font-semibold text-slate-600">
          {data[safeStart]?.name || ""} — {data[safeEnd]?.name || ""}
        </span>
        <span className="text-[11px] font-medium text-slate-400">
          {data[safeEnd]?.name || ""}
        </span>
      </div>

      <div className="relative h-8 flex items-center">
        <div className="absolute left-0 right-0 h-2 rounded-full bg-slate-200" />
        <div
          className="absolute h-2 rounded-full shadow-sm"
          style={{
            left: `${left}%`,
            width: `${selectedWidth}%`,
            background: "linear-gradient(90deg, #6366f1 0%, #14b8a6 100%)",
          }}
        />
        <div className="absolute inset-x-0 flex justify-between pointer-events-none">
          {data.map((_, index) => (
            <span key={index} className="w-0.5 h-1 rounded-full bg-slate-300" />
          ))}
        </div>

        <input
          type="range"
          min={0}
          max={maxIndex}
          step={1}
          value={safeStart}
          onChange={(event) => setStart(event.target.value)}
          className="range-thumb-start absolute inset-x-0 w-full appearance-none bg-transparent pointer-events-none z-20"
          aria-label="Start of chart range"
        />
        <input
          type="range"
          min={0}
          max={maxIndex}
          step={1}
          value={safeEnd}
          onChange={(event) => setEnd(event.target.value)}
          className="range-thumb-end absolute inset-x-0 w-full appearance-none bg-transparent pointer-events-none z-30"
          aria-label="End of chart range"
        />
      </div>

      <style>{`
        .range-thumb-start::-webkit-slider-thumb,
        .range-thumb-end::-webkit-slider-thumb {
          -webkit-appearance: none;
          appearance: none;
          width: 16px;
          height: 16px;
          border-radius: 9999px;
          background: white;
          border: 3px solid #6366f1;
          box-shadow: 0 2px 8px rgba(15, 23, 42, 0.20);
          cursor: grab;
          pointer-events: auto;
        }
        .range-thumb-end::-webkit-slider-thumb {
          border-color: #14b8a6;
        }
        .range-thumb-start::-moz-range-thumb,
        .range-thumb-end::-moz-range-thumb {
          width: 12px;
          height: 12px;
          border-radius: 9999px;
          background: white;
          border: 3px solid #6366f1;
          box-shadow: 0 2px 8px rgba(15, 23, 42, 0.20);
          cursor: grab;
          pointer-events: auto;
        }
        .range-thumb-end::-moz-range-thumb { border-color: #14b8a6; }
      `}</style>
    </div>
  );
}

function sliceChartRange(data, startIndex, endIndex) {
  if (!Array.isArray(data)) return [];
  if (!data.length) return [];
  const start = Math.max(0, Math.min(startIndex, data.length - 1));
  const end = Math.max(start, Math.min(endIndex, data.length - 1));
  return data.slice(start, end + 1);
}

function formatCrores(value) {
  const amount = number(value);
  return `₹${amount.toFixed(2)} Cr`;
}

/* Keep Y-axis scale stable while chart windows slide.
   The domain is calculated from the complete dataset, not the
   currently visible slice, so the axis never contracts/expands
   as the slider moves. */
function fixedChartDomain(data = [], keys = [], padding = 0.12) {
  const keyList = Array.isArray(keys) ? keys : [keys];
  const maxValue = Math.max(
    0,
    ...data.flatMap((item) =>
      keyList.map((key) => number(item?.[key]))
    )
  );

  if (!Number.isFinite(maxValue) || maxValue <= 0) {
    return [0, 1];
  }

  return [0, Math.ceil(maxValue * (1 + padding))];
}

/* =========================================================
   OB TARGET VS ACHIEVEMENT SECTION
========================================================= */
// OB data starts empty. It is populated only after an OB Target workbook is uploaded.
const EMPTY_OB_TARGET_STATE = { rows: [], fiscalYearStart: null, fileName: null };

const OB_VERTICAL_ALIASES = {
  auto: ["automobiles", "automobile", "auto"],
  ecom: ["e-com", "ecom", "e-commerce", "e commerce"],
  "f&l": ["fashion&lifestyle", "fashion & lifestyle", "fashion and lifestyle", "f&l"],
  fmcd: ["fmcd"],
  fmcg: ["fmcg"],
  lsc: ["healthcare&pharma", "health care and pharma", "healthcare and pharma", "lsc"],
};

function normalizeOBText(value) {
  return String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function matchOBVertical(targetVertical, opportunityVertical) {
  const target = normalizeOBText(targetVertical);
  const opportunity = normalizeOBText(opportunityVertical);
  const aliases = OB_VERTICAL_ALIASES[String(targetVertical ?? "").trim().toLowerCase()] || [targetVertical];
  return aliases.some((alias) => normalizeOBText(alias) === opportunity) || target === opportunity;
}

function parseOBDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  if (typeof value === "number" && value > 20000 && value < 60000) {
    return new Date(Date.UTC(1899, 11, 30) + value * 86400000);
  }
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function getOBQuarter(date, fiscalYearStart) {
  if (!date) return null;
  const month = date.getMonth();
  const year = date.getFullYear();
  const fiscalStart = month >= 3 ? year : year - 1;
  if (fiscalStart !== fiscalYearStart) return null;
  return month >= 3 ? Math.floor((month - 3) / 3) + 1 : 4;
}

function getOBOwnerMatch(targetOwner, opportunityOwner, allOpportunityOwners) {
  const target = normalizeOBText(targetOwner);
  const owner = normalizeOBText(opportunityOwner);
  if (!target || !owner) return false;
  if (target === owner) return true;
  // Target workbook uses shortened first names for several employees.
  // Use a first-name match only when it identifies exactly one owner in the source data.
  const targetFirst = String(targetOwner).trim().split(/\s+/)[0].toLowerCase();
  const matchingOwners = [...new Set(allOpportunityOwners)].filter((name) =>
    String(name).trim().split(/\s+/)[0].toLowerCase() === targetFirst
  );
  return matchingOwners.length === 1 && normalizeOBText(matchingOwners[0]) === owner;
}

function readOBTargetWorkbook(file) {
  return file.arrayBuffer().then((buffer) => {
    const workbook = XLSX.read(buffer, { type: "array", cellDates: true });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: null });
    const headerIndex = matrix.findIndex((row) => {
      const cells = row.map((cell) => normalizeOBText(cell));
      return cells.includes("vertical") && (cells.includes("region") || cells.includes("individual"));
    });
    if (headerIndex < 0) throw new Error("Could not find the Vertical and Region columns in the OB Target sheet.");
    const headers = matrix[headerIndex].map((cell) => String(cell ?? "").trim());
    const indexOf = (name) => headers.findIndex((header) => normalizeOBText(header) === normalizeOBText(name));
    const verticalIndex = indexOf("Vertical");
    const ownerIndex = indexOf("Region") >= 0 ? indexOf("Region") : indexOf("Individual");
    const quarterIndexes = [1, 2, 3, 4].map((q) => indexOf(`Q${q}`));
    const rows = matrix.slice(headerIndex + 1).map((row) => ({
      vertical: String(row[verticalIndex] ?? "").trim(),
      owner: String(row[ownerIndex] ?? "").trim(),
      q1: quarterIndexes[0] >= 0 && row[quarterIndexes[0]] !== null && row[quarterIndexes[0]] !== "" ? number(row[quarterIndexes[0]]) : null,
      q2: quarterIndexes[1] >= 0 && row[quarterIndexes[1]] !== null && row[quarterIndexes[1]] !== "" ? number(row[quarterIndexes[1]]) : null,
      q3: quarterIndexes[2] >= 0 && row[quarterIndexes[2]] !== null && row[quarterIndexes[2]] !== "" ? number(row[quarterIndexes[2]]) : null,
      q4: quarterIndexes[3] >= 0 && row[quarterIndexes[3]] !== null && row[quarterIndexes[3]] !== "" ? number(row[quarterIndexes[3]]) : null,
    })).filter((row) => row.vertical && row.owner && !/total/i.test(row.owner));
    if (!rows.length) throw new Error("No individual OB target rows were found in the uploaded workbook.");
    const fyText = `${file.name} ${matrix.slice(0, headerIndex + 1).flat().join(" ")}`;
    // Detect the financial year from the uploaded workbook; never assume a default FY.
    const fullFyMatch = fyText.match(/FY\s*[-']?\s*(20\d{2})\s*[-–/]\s*(\d{2,4})/i);
    const shortFyMatch = fyText.match(/FY\s*[-']?\s*(\d{2})\b/i);
    const fiscalYearStart = fullFyMatch
      ? Number(fullFyMatch[1])
      : shortFyMatch
        ? 2000 + Number(shortFyMatch[1]) - 1
        : null;
    if (!fiscalYearStart) {
      throw new Error("Could not identify the financial year. Include it in the OB Target workbook filename or header (for example, FY 2026-27). No default financial year will be assumed.");
    }
    return { rows, fiscalYearStart, fileName: file.name };
  });
}

function formatOBCr(value) {
  return `₹${(Number(value) || 0).toFixed(2)} Cr`;
}

function OBTargetUploadButton() {
  const [uploading, setUploading] = useState(false);
  const [uploaded, setUploaded] = useState(false);
  const [error, setError] = useState("");

  const handleUpload = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError("");
    setUploaded(false);
    try {
      const next = await readOBTargetWorkbook(file);
      window.dispatchEvent(new CustomEvent("sales-dashboard-ob-targets-updated", { detail: next }));
      setUploaded(true);
    } catch (uploadError) {
      setError(uploadError?.message || "Could not read the OB Target workbook.");
    } finally {
      setUploading(false);
      event.target.value = "";
    }
  };

  return (
    <div className="flex flex-col items-end gap-1">
      <label className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold cursor-pointer hover:bg-indigo-700">
        <input type="file" accept=".xlsx,.xls,.xlsm" className="hidden" onChange={handleUpload} />
        <span>{uploading ? "Uploading..." : uploaded ? "Uploaded ✓" : "Upload OB Target"}</span>
      </label>
      {error && <span className="text-xs text-red-600 max-w-xs text-right">{error}</span>}
    </div>
  );
}

function OrderBookTargetSection({ opportunities, compactOnly = false, quarterFilter = [], ownerFilter = [], pcsVerticalFilter = [], onExportData }) {
  // OB targets are intentionally session-only. A fresh workbook upload is required
  // whenever the dashboard is reopened or refreshed.
  const [targetState, setTargetState] = useState(EMPTY_OB_TARGET_STATE);
  const [selectedQuarter, setSelectedQuarter] = useState("Q1");
  const [uploadError, setUploadError] = useState("");
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    const updateTargets = (event) => {
      const next = event.detail;
      if (next?.rows) setTargetState(next);
    };
    window.addEventListener("sales-dashboard-ob-targets-updated", updateTargets);
    return () => window.removeEventListener("sales-dashboard-ob-targets-updated", updateTargets);
  }, []);

  const selectedQuarterNumbers = useMemo(() => {
    if (!quarterFilter.length) return [1, 2, 3, 4];
    const matches = quarterFilter.map((label) => {
      const match = String(label).match(/^Q([1-4])\s+(\d{4})$/);
      return match && Number(match[2]) === Number(targetState.fiscalYearStart) ? Number(match[1]) : null;
    }).filter(Boolean);
    return matches.length ? matches : [];
  }, [quarterFilter, targetState.fiscalYearStart]);

  const owners = useMemo(() => opportunities.map((row) => text(row["Assigned To"])).filter(Boolean), [opportunities]);
  const achievementRows = useMemo(() => targetState.rows.map((target) => {
    const quarterAchievements = [1, 2, 3, 4].map((quarter) => {
      return opportunities.reduce((sum, opportunity) => {
        const date = parseOBDate(opportunity["Opportunity Created Date"]);
        const assignedTo = text(opportunity["Assigned To"]);
        const vertical = text(opportunity["PCS Vertical"] || opportunity["PCS  Vertical"] || opportunity["PCS_Vertical"]);
        if (
          getOutcome(opportunity) !== "Won" ||
          getOBQuarter(date, Number(targetState.fiscalYearStart)) !== quarter ||
          !matchOBVertical(target.vertical, vertical) ||
          !getOBOwnerMatch(target.owner, assignedTo, owners)
        ) return sum;
        return sum + getOpportunityValueCrores(opportunity);
      }, 0);
    });
    const targets = [target.q1, target.q2, target.q3, target.q4];
    const totalTarget = targets.reduce((sum, value) => sum + (value == null ? 0 : Number(value)), 0);
    const totalAchieved = quarterAchievements.reduce((sum, value) => sum + value, 0);
    return {
      ...target,
      hasOwnerMatch: owners.some((owner) => getOBOwnerMatch(target.owner, owner, owners)),
      quarterAchievements,
      totalTarget,
      totalAchieved,
      achievementPct: totalTarget > 0 ? (totalAchieved / totalTarget) * 100 : null,
      balance: totalTarget - totalAchieved,
    };
  }), [targetState, opportunities, owners]);

  // Won opportunities are also checked against the uploaded target matrix.
  // A row is flagged when the owner/vertical has no target row, or when its
  // matching row has a blank target for that specific quarter.
  const wonWithoutTargetRows = useMemo(() => {
    const grouped = new Map();
    opportunities.forEach((opportunity) => {
      if (getOutcome(opportunity) !== "Won") return;
      const date = parseOBDate(opportunity["Opportunity Created Date"]);
      const quarter = getOBQuarter(date, Number(targetState.fiscalYearStart));
      if (!quarter || !selectedQuarterNumbers.includes(quarter)) return;
      const owner = text(opportunity["Assigned To"]) || "Unassigned";
      const vertical = text(opportunity["PCS Vertical"] || opportunity["PCS  Vertical"] || opportunity["PCS_Vertical"]) || "Unknown";
      if (ownerFilter.length && !ownerFilter.some((item) => getOBOwnerMatch(item, owner, owners))) return;
      if (pcsVerticalFilter.length && !pcsVerticalFilter.some((item) => matchOBVertical(item, vertical))) return;

      const matchingTargets = targetState.rows.filter((target) =>
        matchOBVertical(target.vertical, vertical) && getOBOwnerMatch(target.owner, owner, owners)
      );
      const quarterTarget = matchingTargets.find((target) => target[`q${quarter}`] != null);
      if (quarterTarget) return;

      const key = `${normalizeOBText(owner)}|${normalizeOBText(vertical)}|Q${quarter}`;
      if (!grouped.has(key)) {
        grouped.set(key, {
          owner,
          vertical,
          quarter: `Q${quarter}`,
          opportunityCount: 0,
          wonValue: 0,
          reason: matchingTargets.length ? "Quarter target is blank" : "No matching owner + vertical target row",
          opportunities: [],
        });
      }
      const group = grouped.get(key);
      group.opportunityCount += 1;
      group.wonValue += getOpportunityValueCrores(opportunity);
      group.opportunities.push({
        id: text(opportunity["Opportunity ID"] || opportunity["Opp ID"] || "—"),
        name: text(opportunity["Opportunity Name"] || "—"),
        stage: text(opportunity["Opportunity Stage"]),
        createdDate: date ? date.toLocaleDateString("en-IN") : "—",
        value: getOpportunityValueCrores(opportunity),
      });
    });
    return [...grouped.values()].sort((a, b) => b.wonValue - a.wonValue);
  }, [opportunities, targetState, selectedQuarterNumbers, ownerFilter, pcsVerticalFilter, owners]);

  const visibleAchievementRows = useMemo(() => achievementRows.filter((row) => {
    const ownerMatches = !ownerFilter.length || ownerFilter.some((owner) => getOBOwnerMatch(row.owner, owner, owners));
    const verticalMatches = !pcsVerticalFilter.length || pcsVerticalFilter.some((vertical) => matchOBVertical(row.vertical, vertical));
    return ownerMatches && verticalMatches;
  }), [achievementRows, ownerFilter, pcsVerticalFilter, owners]);

  const totals = useMemo(() => {
    const target = visibleAchievementRows.reduce((sum, row) => sum + selectedQuarterNumbers.reduce((qSum, q) => {
      const value = row[`q${q}`];
      return qSum + (value == null ? 0 : Number(value));
    }, 0), 0);
    // KPI achievement includes only quarters where this owner + vertical
    // has an assigned quarterly target. Wins without a quarterly target are
    // reported separately and must not inflate Total Achieved.
    const achieved = visibleAchievementRows.reduce((sum, row) => sum + selectedQuarterNumbers.reduce((qSum, q) => {
      const quarterTarget = row[`q${q}`];
      return qSum + (quarterTarget == null ? 0 : (row.quarterAchievements[q - 1] || 0));
    }, 0), 0);
    return { target, achieved, pct: target > 0 ? achieved / target * 100 : 0, balance: target - achieved };
  }, [visibleAchievementRows, selectedQuarterNumbers]);

  useEffect(() => {
    if (!onExportData) return;
    const quarterRows = visibleAchievementRows.map((row) => ({
      Vertical: row.vertical,
      Individual: row.owner,
      Target: row[`q${Number((quarterFilter[0] || "Q1").match(/^Q([1-4])/ )?.[1] || 1)}`] ?? null,
      Achieved: row.quarterAchievements[Number((quarterFilter[0] || "Q1").match(/^Q([1-4])/ )?.[1] || 1) - 1] || 0,
      "Annual Target": row.totalTarget,
      "Annual Achieved": row.totalAchieved,
      "Achievement %": row.achievementPct,
      Balance: row.balance,
    }));
    onExportData({
      kpis: [{ "OB Target": totals.target, "OB Achieved": totals.achieved, "Achievement %": totals.pct, Balance: totals.balance }],
      quarterly: quarterRows,
      annual: visibleAchievementRows.map((row) => ({ Vertical: row.vertical, Individual: row.owner, Target: row.totalTarget, Achieved: row.totalAchieved, "Achievement %": row.achievementPct, Balance: row.balance })),
      detail: visibleAchievementRows.map((row) => ({ Vertical: row.vertical, Individual: row.owner, "Q1 Target": row.q1, "Q1 Achieved": row.quarterAchievements[0], "Q2 Target": row.q2, "Q2 Achieved": row.quarterAchievements[1], "Q3 Target": row.q3, "Q3 Achieved": row.quarterAchievements[2], "Q4 Target": row.q4, "Q4 Achieved": row.quarterAchievements[3], "Annual Target": row.totalTarget, "Annual Achieved": row.totalAchieved, "Achievement %": row.achievementPct, Balance: row.balance })),
      wonWithoutTarget: wonWithoutTargetRows.flatMap((row) => row.opportunities.map((item) => ({ Vertical: row.vertical, Individual: row.owner, Quarter: row.quarter, "Opportunity ID": item.id, "Opportunity Name": item.name, Stage: item.stage, "Created Date": item.createdDate, "Won Value (Cr)": item.value, Reason: row.reason }))),
    });
  }, [visibleAchievementRows, totals, quarterFilter, onExportData, wonWithoutTargetRows]);

  const chartQuarter = quarterFilter.length
    ? `Q${Number(String(quarterFilter[0]).match(/^Q([1-4])/)?.[1] || 1)}`
    : selectedQuarter;

  const quarterChartData = useMemo(() => visibleAchievementRows.map((row) => {
    const q = Number(chartQuarter.slice(1)) - 1;
    const quarterTarget = row[`q${q + 1}`];
    return {
      name: `${row.owner} · ${row.vertical}`,
      target: quarterTarget == null ? 0 : Number(quarterTarget),
      achieved: row.quarterAchievements[q],
      completed: Math.min(row.quarterAchievements[q], quarterTarget == null ? 0 : Number(quarterTarget)),
      remaining: Math.max((quarterTarget == null ? 0 : Number(quarterTarget)) - row.quarterAchievements[q], 0),
      overTarget: Math.max(row.quarterAchievements[q] - (quarterTarget == null ? 0 : Number(quarterTarget)), 0),
      hasTarget: quarterTarget != null,
    };
  }).filter((row) => row.hasTarget), [visibleAchievementRows, chartQuarter]);

  // Annual chart includes only owner + vertical combinations with an
  // assigned annual target. Unmatched wins remain in the separate exception table.
  const annualChartData = useMemo(() => visibleAchievementRows.map((row) => {
    // Annual chart compares achievement only in quarters that have an
    // assigned target. The detailed table still shows all quarterly wins,
    // including wins in blank-target quarters.
    const targetBackedAchieved = [1, 2, 3, 4].reduce((sum, quarter) => {
      return sum + (row[`q${quarter}`] == null ? 0 : (row.quarterAchievements[quarter - 1] || 0));
    }, 0);
    return {
      name: `${row.owner} · ${row.vertical}`,
      target: row.totalTarget,
      achieved: targetBackedAchieved,
      completed: Math.min(targetBackedAchieved, row.totalTarget),
      remaining: Math.max(row.totalTarget - targetBackedAchieved, 0),
      overTarget: Math.max(targetBackedAchieved - row.totalTarget, 0),
    };
  }).filter((row) => row.target > 0), [visibleAchievementRows]);

  const handleUpload = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setUploadError("");
    try {
      const next = await readOBTargetWorkbook(file);
      setTargetState(next);
    } catch (error) {
      setUploadError(error?.message || "Could not read the OB Target workbook.");
    } finally {
      setUploading(false);
      event.target.value = "";
    }
  };

  if (compactOnly) {
    const hasUploadedTargets = targetState.rows.length > 0;
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-5">
        <KPI title="Total OB Target" value={hasUploadedTargets ? formatOBCr(totals.target) : "—"} subtitle={hasUploadedTargets ? (quarterFilter.length ? "Selected fiscal quarter(s)" : "Full financial year") : "Upload OB Target workbook"} icon={Target} iconClass="bg-indigo-50 text-indigo-600" />
        <KPI title="Total Achieved" value={hasUploadedTargets ? formatOBCr(totals.achieved) : "—"} subtitle={hasUploadedTargets ? "Filtered opportunities" : "Awaiting target workbook"} icon={Trophy} iconClass="bg-emerald-50 text-emerald-600" />
        <KPI title="Achievement %" value={hasUploadedTargets && totals.target > 0 ? `${totals.pct.toFixed(1)}%` : "—"} subtitle={hasUploadedTargets ? "Achieved / target" : "Awaiting target workbook"} icon={TrendingUp} iconClass="bg-blue-50 text-blue-600" />
        <KPI title="OB Balance" value={hasUploadedTargets ? formatOBCr(totals.balance) : "—"} subtitle={hasUploadedTargets ? "Target less achieved" : "Awaiting target workbook"} icon={IndianRupee} iconClass="bg-amber-50 text-amber-600" />
      </div>
    );
  }

  if (!targetState.rows.length) {
    return (
      <section className="mb-8 rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
        <Target className="mx-auto mb-3 text-slate-400" size={30} />
        <h3 className="text-base font-semibold text-slate-700">OB analysis not loaded yet</h3>
        <p className="mt-1 text-sm text-slate-500">Upload an OB Target workbook using the button at the top of the page to view the KPIs, charts and detailed table.</p>
      </section>
    );
  }

  return (
    <section className="space-y-5 mb-8">
      {achievementRows.some((row) => !row.hasOwnerMatch) && (
        <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
          No matching Assigned To value was found for: {[...new Set(achievementRows.filter((row) => !row.hasOwnerMatch).map((row) => row.owner))].join(", ")}. Their achieved values remain zero until the owner names match the Opportunity Data.
        </p>
      )}

      <div className="grid grid-cols-1 gap-6">
        <ChartCard title="Quarterly Target vs Achieved" subtitle="Individual-wise comparison for the selected quarter">
          <div className="flex justify-end mb-3">
            <select value={chartQuarter} onChange={(event) => setSelectedQuarter(event.target.value)} className="border border-slate-200 rounded-lg px-3 py-2 text-sm bg-white">
              {["Q1", "Q2", "Q3", "Q4"].map((quarter) => <option key={quarter} value={quarter}>{quarter}</option>)}
            </select>
          </div>
          <div style={{ height: `${Math.max(460, quarterChartData.length * 42 + 90)}px` }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={quarterChartData} layout="vertical" margin={{ top: 8, right: 34, left: 110, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                <XAxis type="number" axisLine={false} tickLine={false} tickFormatter={(value) => `${Number(value).toFixed(0)} Cr`} tick={{ fill: "#334155", fontSize: 12, fontWeight: 500 }} />
                <YAxis type="category" dataKey="name" width={105} axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: "#334155", fontWeight: 500 }} />
                <Tooltip formatter={(value) => formatOBCr(value)} />
                <Legend />
                <Bar dataKey="completed" name="Achieved" stackId="ob" fill="#4f46e5" radius={[0, 0, 0, 0]}>
                  <LabelList dataKey="completed" position="inside" formatter={(v) => v > 0 ? Number(v).toFixed(1) : ""} fill="#fff" fontSize={10} />
                </Bar>
                <Bar dataKey="remaining" name="Target remaining" stackId="ob" fill="#cbd5e1" radius={[0, 5, 5, 0]}>
                  <LabelList dataKey="target" position="right" formatter={(v) => v > 0 ? Number(v).toFixed(1) : ""} fill="#334155" fontSize={10} />
                </Bar>
                <Bar dataKey="overTarget" name="Above target" stackId="ob" fill="#0d9488" radius={[0, 5, 5, 0]}>
                  <LabelList dataKey="overTarget" position="right" formatter={(v) => v > 0 ? `+${Number(v).toFixed(1)}` : ""} fill="#0f766e" fontSize={10} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </ChartCard>

        <ChartCard title="Annual Target vs Achieved" subtitle="Individual-wise FY comparison">
          <div style={{ height: `${Math.max(460, annualChartData.length * 42 + 90)}px` }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={annualChartData} layout="vertical" margin={{ top: 8, right: 34, left: 110, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                <XAxis type="number" axisLine={false} tickLine={false} tickFormatter={(value) => `${Number(value).toFixed(0)} Cr`} tick={{ fill: "#334155", fontSize: 12, fontWeight: 500 }} />
                <YAxis type="category" dataKey="name" width={105} axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: "#334155", fontWeight: 500 }} />
                <Tooltip formatter={(value) => formatOBCr(value)} />
                <Legend />
                <Bar dataKey="completed" name="Achieved" stackId="annual" fill="#0d9488">
                  <LabelList dataKey="completed" position="inside" formatter={(v) => v > 0 ? Number(v).toFixed(1) : ""} fill="#fff" fontSize={10} />
                </Bar>
                <Bar dataKey="remaining" name="Target remaining" stackId="annual" fill="#cbd5e1" radius={[0, 5, 5, 0]}>
                  <LabelList dataKey="target" position="right" formatter={(v) => v > 0 ? Number(v).toFixed(1) : ""} fill="#334155" fontSize={10} />
                </Bar>
                <Bar dataKey="overTarget" name="Above target" stackId="annual" fill="#4f46e5" radius={[0, 5, 5, 0]}>
                  <LabelList dataKey="overTarget" position="right" formatter={(v) => v > 0 ? `+${Number(v).toFixed(1)}` : ""} fill="#4338ca" fontSize={10} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </ChartCard>
      </div>

      <ChartCard title="Detailed OB Target vs Achievement" subtitle="Quarterly and annual comparison by vertical and individual · Values in Crores">
        <div className="mb-3 flex flex-wrap gap-2 text-[11px] font-medium">
          <span className="rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-amber-800">No target assigned</span>
          <span className="rounded-md border border-emerald-200 bg-emerald-100 px-2 py-1 text-emerald-800">Achievement against target</span>
          <span className="rounded-md border border-orange-200 bg-orange-100 px-2 py-1 text-orange-800">Achievement without target</span>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full min-w-[1450px] text-xs border-collapse">
            <thead>
              <tr className="bg-slate-50 text-slate-600">
                <th rowSpan={2} className="px-3 py-3 text-left border border-slate-200">Vertical</th>
                <th rowSpan={2} className="px-3 py-3 text-left border border-slate-200">Individual</th>
                {["Q1", "Q2", "Q3", "Q4"].map((q) => <th key={q} colSpan={2} className="px-3 py-2 text-center border border-slate-200">{q}</th>)}
                <th rowSpan={2} className="px-3 py-3 text-right border border-slate-200">Annual Target</th>
                <th rowSpan={2} className="px-3 py-3 text-right border border-slate-200">Annual Achieved</th>
                <th rowSpan={2} className="px-3 py-3 text-right border border-slate-200">Achievement %</th>
                <th rowSpan={2} className="px-3 py-3 text-right border border-slate-200">Balance</th>
              </tr>
              <tr className="bg-slate-50 text-slate-500">
                {["Q1", "Q2", "Q3", "Q4"].flatMap((q) => [
                  <th key={`${q}-t`} className="px-3 py-2 text-right border border-slate-200">Target</th>,
                  <th key={`${q}-a`} className="px-3 py-2 text-right border border-slate-200">Achieved</th>,
                ])}
              </tr>
            </thead>
            <tbody>
              {achievementRows.map((row, index) => (
                <tr key={`${row.vertical}-${row.owner}-${index}`} className="hover:bg-slate-50">
                  <td className="px-3 py-2.5 border border-slate-200 font-medium">{row.vertical}</td>
                  <td className="px-3 py-2.5 border border-slate-200 font-semibold whitespace-nowrap">{row.owner}</td>
                  {[row.q1, row.q2, row.q3, row.q4].map((target, qIndex) => {
                    const achieved = Number(row.quarterAchievements[qIndex] || 0);
                    const hasTarget = target !== null && target !== undefined;
                    const targetClass = hasTarget
                      ? "bg-indigo-50 text-indigo-900"
                      : "bg-amber-50 text-amber-800";
                    const achievedClass = !hasTarget && achieved > 0
                      ? "bg-orange-100 text-orange-900 font-semibold"
                      : hasTarget && achieved > 0
                        ? "bg-emerald-100 text-emerald-900 font-semibold"
                        : "bg-slate-50 text-slate-600";
                    return (
                      <Fragment key={qIndex}>
                        <td className={`px-3 py-2.5 text-right border border-slate-200 ${targetClass}`}>{!hasTarget ? <span>No Target</span> : Number(target).toFixed(2)}</td>
                        <td className={`px-3 py-2.5 text-right border border-slate-200 ${achievedClass}`}>{achieved.toFixed(2)}</td>
                      </Fragment>
                    );
                  })}
                  <td className={`px-3 py-2.5 text-right border border-slate-200 font-semibold ${row.totalTarget > 0 ? "bg-indigo-50 text-indigo-900" : "bg-amber-50 text-amber-800"}`}>{row.totalTarget.toFixed(2)}</td>
                  <td className={`px-3 py-2.5 text-right border border-slate-200 font-semibold ${row.totalTarget <= 0 && row.totalAchieved > 0 ? "bg-orange-100 text-orange-900" : row.totalTarget > 0 && row.totalAchieved > 0 ? "bg-emerald-100 text-emerald-900" : "bg-slate-50 text-slate-600"}`}>{row.totalAchieved.toFixed(2)}</td>
                  <td className="px-3 py-2.5 text-right border border-slate-200">{row.achievementPct == null ? "—" : `${row.achievementPct.toFixed(1)}%`}</td>
                  <td className={`px-3 py-2.5 text-right border border-slate-200 font-semibold ${row.balance < 0 ? "text-emerald-600" : "text-slate-700"}`}>{row.balance.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </ChartCard>

      <ChartCard title="Won Opportunities Without Quarterly Target" subtitle="Won cases where the owner and vertical have no target row, or the target is blank for that quarter · Based on Opportunity Created Date">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div className="text-sm text-slate-600">
            <span className="font-semibold text-slate-900">{wonWithoutTargetRows.reduce((sum, row) => sum + row.opportunityCount, 0)}</span> Won opportunities · <span className="font-semibold text-slate-900">{formatOBCr(wonWithoutTargetRows.reduce((sum, row) => sum + row.wonValue, 0))}</span> without quarterly target
          </div>
          <span className="text-xs text-slate-400">Does not change target achievement KPIs</span>
        </div>
        {wonWithoutTargetRows.length ? (
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[1050px] text-xs border-collapse">
              <thead>
                <tr className="bg-amber-50 text-slate-600">
                  {['Individual', 'Vertical', 'Quarter', 'Won Opportunities', 'Won Value (Cr)', 'Target Status', 'Opportunity Details'].map((heading) => (
                    <th key={heading} className="px-3 py-3 text-left border border-slate-200">{heading}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {wonWithoutTargetRows.map((row) => (
                  <tr key={`${row.owner}-${row.vertical}-${row.quarter}`} className="hover:bg-slate-50 align-top">
                    <td className="px-3 py-3 border border-slate-200 font-semibold whitespace-nowrap">{row.owner}</td>
                    <td className="px-3 py-3 border border-slate-200">{row.vertical}</td>
                    <td className="px-3 py-3 border border-slate-200">{row.quarter}</td>
                    <td className="px-3 py-3 border border-slate-200 text-right">{row.opportunityCount}</td>
                    <td className="px-3 py-3 border border-slate-200 text-right font-semibold">{row.wonValue.toFixed(2)}</td>
                    <td className="px-3 py-3 border border-slate-200"><span className="inline-flex rounded-full bg-amber-100 text-amber-800 px-2 py-1">{row.reason}</span></td>
                    <td className="px-3 py-3 border border-slate-200">
                      <div className="space-y-1">
                        {row.opportunities.map((item, index) => (
                          <div key={`${item.id}-${index}`} className="text-slate-600">
                            <span className="font-semibold text-slate-800">{item.id}</span> · {item.name} · {item.stage} · {item.createdDate} · {formatOBCr(item.value)}
                          </div>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-8 text-center text-sm text-slate-500">No Won opportunities without a quarterly target for the selected filters.</div>
        )}
      </ChartCard>
    </section>
  );
}


function Opportunities({
  data,
  settings = {},
}) {
  /* =======================================================
     SETTINGS
  ======================================================= */

  const currency =
    settings.currency || "INR";

  const valueDisplay =
    settings.valueDisplay || "Crores";

  const ageWarning =
    number(
      settings?.opportunityRisk
        ?.ageWarning
    ) || 60;

  const ageCritical =
    number(
      settings?.opportunityRisk
        ?.ageCritical
    ) || 90;

  const highValueThreshold =
    number(
      settings?.opportunityRisk
        ?.highValueThreshold
    ) || 0;

  const highValueThresholdAmount =
    highValueThreshold * 10000000;

  /* =======================================================
     OPPORTUNITIES DATA
  ======================================================= */

  const opportunities = useMemo(() => {
    if (
      Array.isArray(
        data?.opportunities
      )
    ) {
      return data.opportunities;
    }

    if (
      Array.isArray(
        data?.currentOpportunities
      )
    ) {
      return data.currentOpportunities;
    }

    if (
      Array.isArray(
        data?.processed
          ?.opportunities
      )
    ) {
      return data.processed
        .opportunities;
    }

    return [];
  }, [data]);

  /* =======================================================
     FILTER STATE
  ======================================================= */

  const [search, setSearch] = useState("");
  const [outcomeFilter, setOutcomeFilter] = useState([]);
  const [stageFilter, setStageFilter] = useState([]);
  const [ownerFilter, setOwnerFilter] = useState([]);
  const [pcsVerticalFilter, setPcsVerticalFilter] = useState([]);
  const [industryFilter, setIndustryFilter] = useState([]);
  const [regionFilter, setRegionFilter] = useState([]);
  const [ageFilter, setAgeFilter] = useState([]);
  const [weekFilter, setWeekFilter] = useState([]);
  const [monthFilter, setMonthFilter] = useState([]);
  const [yearFilter, setYearFilter] = useState([]);
  const [quarterFilter, setQuarterFilter] = useState([]);
  const [openFilter, setOpenFilter] = useState(null);
  const [obExportData, setObExportData] = useState({ kpis: [], quarterly: [], annual: [], detail: [] });

  // Independent fixed-width chart windows. Moving these sliders changes
  // which records are visible, while the chart itself stays the same size.
  const [pipelineStageRange, setPipelineStageRange] = useState([0, 5]);
  const [monthlyRange, setMonthlyRange] = useState([0, 5]);
  const [weeklyRange, setWeeklyRange] = useState([0, 7]);
  const [regionalRange, setRegionalRange] = useState([0, 3]);
  const [outcomeMonthlyRange, setOutcomeMonthlyRange] = useState([0, 5]);

  /* =======================================================
     FILTER OPTIONS
  ======================================================= */

  const filterOptions = useMemo(() => {
    const unique = (values) => [...new Set(values.filter(Boolean))];
    const sortOptions = (values, type) => [...values].sort((a, b) => {
      if (type === "week") {
        const ma = a.match(/^Week\s+(\d+)\s+([A-Za-z]{3})\s+(\d{4})$/);
        const mb = b.match(/^Week\s+(\d+)\s+([A-Za-z]{3})\s+(\d{4})$/);
        const monthIndex = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
        return ma && mb
          ? (Number(mb[3]) * 10000 + monthIndex[mb[2]] * 10 + Number(mb[1])) -
            (Number(ma[3]) * 10000 + monthIndex[ma[2]] * 10 + Number(ma[1]))
          : b.localeCompare(a);
      }
      if (type === "month") return new Date(`1 ${a}`).getTime() - new Date(`1 ${b}`).getTime();
      if (type === "year") return Number(a) - Number(b);
      if (type === "quarter") {
        const ma = a.match(/Q(\d) (\d+)/);
        const mb = b.match(/Q(\d) (\d+)/);
        return ma && mb ? Number(ma[2]) * 10 + Number(ma[1]) - (Number(mb[2]) * 10 + Number(mb[1])) : a.localeCompare(b);
      }
      return a.localeCompare(b);
    });

    return {
      outcomes: unique(opportunities.map(getOutcome)).sort(),
      stages: unique(opportunities.map(getStage)).sort(),
      owners: unique(opportunities.map(getOwner)).sort(),
      pcsVerticals: unique(opportunities.map(getPCSVertical)).sort(),
      industries: unique(opportunities.map(getIndustry)).sort(),
      regions: unique(opportunities.map(getRegion)).sort(),
      ages: [`<${ageWarning} days`, `${ageWarning}–${ageCritical} days`, `>${ageCritical} days`],
      weeks: sortOptions(unique(opportunities.map((row) => getWeekInfo(row).label)), "week"),
      months: sortOptions(unique(opportunities.map((row) => getMonthInfo(row).label)), "month"),
      years: sortOptions(unique(opportunities.map((row) => getYearInfo(row).label)), "year"),
      quarters: sortOptions(
        unique(opportunities.map((row) => getFiscalQuarterInfo(row).label))
          .filter((value) => /^Q[1-4]\s+\d{4}$/.test(value)),
        "quarter"
      ),
    };
  }, [opportunities, ageWarning, ageCritical]);

  /* =======================================================
     FILTERED DATA
  ======================================================= */

  const filteredOpportunities = useMemo(() => {
    const query = search.toLowerCase().trim();
    const matchesAny = (selected, value) => selected.length === 0 || selected.includes(value);

    return opportunities.filter((row) => {
      const opportunityName = text(row["Opportunity Name"]);
      const customer = text(row["Customer name"]);
      const opportunityId = text(row["Opportunity ID"]);

      const matchesSearch = !query ||
        opportunityName.toLowerCase().includes(query) ||
        customer.toLowerCase().includes(query) ||
        opportunityId.toLowerCase().includes(query);

      return (
        matchesSearch &&
        matchesAny(outcomeFilter, getOutcome(row)) &&
        matchesAny(stageFilter, getStage(row)) &&
        matchesAny(ownerFilter, getOwner(row)) &&
        matchesAny(pcsVerticalFilter, getPCSVertical(row)) &&
        matchesAny(industryFilter, getIndustry(row)) &&
        matchesAny(regionFilter, getRegion(row)) &&
        matchesAny(ageFilter, getAgeBucket(getAge(row), ageWarning, ageCritical)) &&
        matchesAny(weekFilter, getWeekInfo(row).label) &&
        matchesAny(monthFilter, getMonthInfo(row).label) &&
        matchesAny(yearFilter, getYearInfo(row).label) &&
        matchesAny(quarterFilter, getFiscalQuarterInfo(row).label)
      );
    });
  }, [
    opportunities, search, outcomeFilter, stageFilter, ownerFilter, pcsVerticalFilter, industryFilter,
    regionFilter, ageFilter, weekFilter, monthFilter, yearFilter, quarterFilter,
    ageWarning, ageCritical,
  ]);

  /* =======================================================
     KPI METRICS
  ======================================================= */

  const metrics =
    useMemo(() => {
      const total =
        filteredOpportunities.length;

      const pipelineValue =
        filteredOpportunities.reduce(
          (sum, row) =>
            sum +
            getOpportunityValue(row),
          0
        );

      const wonRows =
        filteredOpportunities.filter(
          (row) =>
            getOutcome(row)
              .toLowerCase()
              .includes("won")
        );

      const lostRows =
        filteredOpportunities.filter(
          (row) =>
            getOutcome(row)
              .toLowerCase()
              .includes("lost")
        );

      const holdRows =
        filteredOpportunities.filter(
          (row) =>
            getOutcome(row)
              .toLowerCase()
              .includes("hold")
        );

      const activeRows =
        filteredOpportunities.filter(
          (row) =>
            getOutcome(row)
              .toLowerCase()
              .includes("active")
        );

      const wonValue =
        wonRows.reduce(
          (sum, row) =>
            sum +
            getOpportunityValue(row),
          0
        );

      const lostValue =
        lostRows.reduce(
          (sum, row) =>
            sum +
            getOpportunityValue(row),
          0
        );

      const activeValue =
        activeRows.reduce(
          (sum, row) =>
            sum +
            getOpportunityValue(row),
          0
        );

      const holdValue =
        holdRows.reduce(
          (sum, row) =>
            sum +
            getOpportunityValue(row),
          0
        );

      const averageAge =
        total > 0
          ? filteredOpportunities.reduce(
              (sum, row) =>
                sum + getAge(row),
              0
            ) / total
          : 0;

      const averageValue =
        total > 0
          ? pipelineValue / total
          : 0;

      const atRisk =
        filteredOpportunities.filter(
          (row) =>
            getAge(row) >
            ageCritical
        ).length;

      const highValue =
        filteredOpportunities.filter(
          (row) =>
            getOpportunityValue(
              row
            ) >=
            highValueThresholdAmount
        ).length;

      const winRate =
        total > 0
          ? (wonRows.length /
              total) *
            100
          : 0;

      const wonLostTotal =
        wonRows.length +
        lostRows.length;

      const wonLossRate =
        wonLostTotal > 0
          ? (wonRows.length /
              wonLostTotal) *
            100
          : 0;

      const proposalDelayValues =
        filteredOpportunities
          .map((row) =>
            number(
              row[
                "Delay in Proposal Submission Date (AU&BB)"
              ]
            )
          )
          .filter(
            (value) =>
              Number.isFinite(value)
          );

      const averageProposalDelay =
        proposalDelayValues.length
          ? proposalDelayValues.reduce(
              (a, b) => a + b,
              0
            ) /
            proposalDelayValues.length
          : 0;

      return {
        total,
        pipelineValue,
        won: wonRows.length,
        lost: lostRows.length,
        hold: holdRows.length,
        active: activeRows.length,
        wonValue,
        lostValue,
        activeValue,
        holdValue,
        averageAge,
        averageValue,
        atRisk,
        highValue,
        winRate,
        wonLossRate,
        averageProposalDelay,
      };
    }, [
      filteredOpportunities,
      ageCritical,
      highValueThresholdAmount,
    ]);

  /* =======================================================
     OUTCOME DATA
  ======================================================= */

  const outcomeData =
    useMemo(() => {
      return [
        {
          name: "Won",
          opportunities:
            metrics.won,
          value:
            metrics.wonValue,
        },
        {
          name: "Active / Pipeline",
          opportunities:
            metrics.active,
          value:
            metrics.activeValue,
        },
        {
          name: "Lost",
          opportunities:
            metrics.lost,
          value:
            metrics.lostValue,
        },
        {
          name: "Hold",
          opportunities:
            metrics.hold,
          value:
            metrics.holdValue,
        },
      ].filter(
        (item) =>
          item.opportunities > 0
      );
    }, [metrics]);

  /* =======================================================
     MONTHLY DATA
  ======================================================= */

  const monthlyData = useMemo(() => {
    const map = {};
    filteredOpportunities.forEach((row) => {
      const info = getMonthInfo(row);
      if (!map[info.label]) map[info.label] = { name: info.label, sortKey: info.key, opportunities: 0, value: 0, wonValue: 0, activeValue: 0, lostValue: 0, holdValue: 0 };
      const value = getOpportunityValueCrores(row);
      map[info.label].opportunities += 1;
      map[info.label].value += value;
      const outcome = getOutcome(row);
      if (outcome === "Won") map[info.label].wonValue += value;
      else if (outcome === "Lost") map[info.label].lostValue += value;
      else if (outcome === "Hold") map[info.label].holdValue += value;
      else map[info.label].activeValue += value;
    });
    return Object.values(map).sort((a, b) => a.sortKey - b.sortKey);
  }, [filteredOpportunities]);

  /* =======================================================
     WEEKLY DATA
  ======================================================= */

  const weeklyData = useMemo(() => {
    const map = {};
    filteredOpportunities.forEach((row) => {
      const info = getWeekInfo(row);
      if (!map[info.label]) map[info.label] = { name: info.label, sortKey: info.key, opportunities: 0, value: 0 };
      map[info.label].opportunities += 1;
      map[info.label].value += getOpportunityValueCrores(row);
    });
    return Object.values(map).sort((a, b) => a.sortKey - b.sortKey);
  }, [filteredOpportunities]);

  /* =======================================================
     STAGE DATA
  ======================================================= */

  const stageData = useMemo(() => sortByValue(aggregateBy(filteredOpportunities, getStage)), [filteredOpportunities]);

  const ownerStageData = useMemo(() => {
    const stages = stageData.map((item) => item.name);
    const map = {};

    filteredOpportunities.forEach((row) => {
      const owner = getOwner(row);
      const stage = getStage(row);
      const value = getOpportunityValueCrores(row);
      if (!map[owner]) map[owner] = { name: owner, total: 0 };
      map[owner][stage] = (map[owner][stage] || 0) + value;
      map[owner].total += value;
    });

    return {
      stages,
      rows: Object.values(map).sort((a, b) => b.total - a.total),
    };
  }, [filteredOpportunities, stageData]);

  /* =======================================================
     OWNER DATA
  ======================================================= */

  const ownerData =
    useMemo(() => {
      return sortByValue(
        aggregateBy(
          filteredOpportunities,
          getOwner
        )
      ).slice(0, 12);
    }, [filteredOpportunities]);

  /* =======================================================
     PCS VERTICAL DATA
  ======================================================= */

  const pcsVerticalData =
    useMemo(() => {
      return sortByValue(
        aggregateBy(
          filteredOpportunities,
          getPCSVertical
        )
      ).slice(0, 10);
    }, [filteredOpportunities]);

  // Priority Download Centre datasets: active pipeline only (Won/Lost/Hold excluded).
  const activePipelineOpportunities = useMemo(
    () => filteredOpportunities.filter((row) => getOutcome(row) === "Active/In Pipeline"),
    [filteredOpportunities]
  );

  const activeOwnerStageData = useMemo(() => {
    const map = new Map();
    activePipelineOpportunities.forEach((row) => {
      const owner = getOwner(row);
      const stage = getStage(row);
      const value = getOpportunityValueCrores(row);
      if (!map.has(owner)) map.set(owner, { "Assigned To": owner, totalValue: 0, totalCount: 0 });
      const item = map.get(owner);
      item[`${stage} Value`] = (item[`${stage} Value`] || 0) + value;
      item[`${stage} Count`] = (item[`${stage} Count`] || 0) + 1;
      item.totalValue += value;
      item.totalCount += 1;
    });
    return [...map.values()].sort((a, b) => b.totalValue - a.totalValue);
  }, [activePipelineOpportunities]);

  const activeVerticalData = useMemo(() =>
    sortByValue(aggregateBy(activePipelineOpportunities, getPCSVertical)).map((item) => ({
      "PCS Vertical": item.name,
      "Pipeline Value (Cr)": Number(item.value.toFixed(2)),
      "Opportunity Count": item.opportunities,
    })), [activePipelineOpportunities]
  );

  // Publish data arrays so Download Centre can show them even when it is a separate view.
  useEffect(() => {
    registerDashboardExport("opportunities", "Opportunities", [
      { key: "priority-stage-summary", label: "Priority · Opportunity Stage Summary", columns: ["Opportunity Stage", "Value (Cr)", "Count"], rows: stageData.map((item) => ({ "Opportunity Stage": item.name, "Value (Cr)": item.value, Count: item.opportunities })) },
      { key: "priority-ob-targets", label: "Priority · Vertical-wise Order Book Targets", rows: obExportData.detail || [] },
      { key: "priority-owner-stage-active", label: "Priority · Assigned To × Opportunity Stage — Active Pipeline", rows: activeOwnerStageData },
      { key: "priority-vertical-active", label: "Priority · Pipeline by PCS Vertical — Active Pipeline", rows: activeVerticalData },
      { key: "priority-vertical-all", label: "Priority · Pipeline by PCS Vertical — Value & Count", rows: pcsVerticalData.map((item) => ({ "PCS Vertical": item.name, "Pipeline Value (Cr)": item.value, "Opportunity Count": item.opportunities })) },
      { key: "opportunity-stage-summary", label: "Opportunity Stage Summary", rows: stageData },
      { key: "ob-detail", label: "OB Detailed Target vs Achievement", rows: obExportData.detail || [] },
      { key: "ob-quarterly", label: "OB Quarterly Target vs Achievement", rows: obExportData.quarterly || [] },
      { key: "ob-annual", label: "OB Annual Target vs Achievement", rows: obExportData.annual || [] },
    ]);
  }, [stageData, obExportData, activeOwnerStageData, activeVerticalData, pcsVerticalData]);

  /* =======================================================
     REPRESENTATIVES BY PCS VERTICAL
     Values are calculated from the filtered source data using
     the requested PCS Vertical × Assigned To mapping.
  ======================================================= */
  const representativeData = useMemo(() => {
    const mappings = [
      { vertical: "Healthcare & Pharma", owners: ["Aditya Pilkhane"] },
      { vertical: "Fashion & Lifestyle", owners: ["Kapil Kumar"] },
      { vertical: "FMCD", owners: ["Pallavi Chandok", "Shashank Agarwal"] },
      { vertical: "Automobiles", owners: ["Rajesh Pattnaik", "Tapasmaya Sahoo"] },
      { vertical: "E-Com + Q-Com", owners: ["Sujit Parida"] },
      { vertical: "FMCG", owners: ["Sunil Singh"] },
    ];

    return mappings.map(({ vertical, owners }) => {
      const normalizeVertical = (value) =>
        text(value)
          .toLowerCase()
          .replace(/[^a-z0-9]/g, "");

      const value = filteredOpportunities.reduce((sum, row) => {
        const rowVertical = normalizeVertical(getPCSVertical(row));
        const targetVertical = normalizeVertical(vertical).replace(/combined$/, "");
        const rowOwner = getOwner(row).trim().toLowerCase();

        // E-Com + Q-Com is intentionally a combined vertical in this table.
        // The source can contain E-Com and Q-Com as separate PCS Vertical
        // values, so both must contribute to Sujit Parida's combined value.
        const isEComQComCombined = /e\s*-?\s*com\s*\+\s*q\s*-?\s*com/i.test(vertical);
        const verticalMatches = isEComQComCombined
          ? ["ecom", "qcom", "ecomqcom"].includes(rowVertical)
          : rowVertical === targetVertical;
        const ownerMatches = owners.some((owner) => rowOwner === owner.toLowerCase());
        return verticalMatches && ownerMatches
          ? sum + getOpportunityValueCrores(row)
          : sum;
      }, 0);

      return {
        vertical,
        representatives: owners.join(" + "),
        value,
      };
    });
  }, [filteredOpportunities]);

  /* =======================================================
     REGION DATA
  ======================================================= */

  const regionData = useMemo(() => {
    const order = { North: 0, South: 1, East: 2, West: 3, "Pan India": 4, "Multiple Locations": 5, Unknown: 6 };
    return aggregateBy(filteredOpportunities, getRegion)
      .sort((a, b) => (order[a.name] ?? 99) - (order[b.name] ?? 99));
  }, [filteredOpportunities]);

  const visibleStageData = useMemo(
    () => sliceChartRange(stageData, pipelineStageRange[0], pipelineStageRange[1]),
    [stageData, pipelineStageRange]
  );

  const visibleMonthlyData = useMemo(
    () => sliceChartRange(monthlyData, monthlyRange[0], monthlyRange[1]),
    [monthlyData, monthlyRange]
  );

  const visibleWeeklyData = useMemo(
    () => sliceChartRange(weeklyData, weeklyRange[0], weeklyRange[1]),
    [weeklyData, weeklyRange]
  );

  const visibleRegionData = useMemo(
    () => sliceChartRange(regionData, regionalRange[0], regionalRange[1]),
    [regionData, regionalRange]
  );

  const visibleOutcomeMonthlyData = useMemo(
    () => sliceChartRange(monthlyData, outcomeMonthlyRange[0], outcomeMonthlyRange[1]),
    [monthlyData, outcomeMonthlyRange]
  );

  /* =======================================================
     AGE DATA
  ======================================================= */

  const ageData =
    useMemo(() => {
      const buckets = [
        {
          name: `<${ageWarning} days`,
          opportunities: 0,
          value: 0,
        },
        {
          name: `${ageWarning}–${ageCritical} days`,
          opportunities: 0,
          value: 0,
        },
        {
          name: `>${ageCritical} days`,
          opportunities: 0,
          value: 0,
        },
      ];

      filteredOpportunities.forEach(
        (row) => {
          const age =
            getAge(row);

          const value = getOpportunityValueCrores(row);

          if (
            age < ageWarning
          ) {
            buckets[0].opportunities++;
            buckets[0].value +=
              value;
          } else if (
            age < ageCritical
          ) {
            buckets[1].opportunities++;
            buckets[1].value +=
              value;
          } else {
            buckets[2].opportunities++;
            buckets[2].value +=
              value;
          }
        }
      );

      return buckets;
    }, [
      filteredOpportunities,
      ageWarning,
      ageCritical,
    ]);

  /* =======================================================
     VALUE BUCKET DATA
  ======================================================= */

  const valueBucketData = useMemo(() => {
    const buckets = [
      { name: "0–1 Cr", min: 0, max: 1, opportunities: 0, value: 0 },
      { name: "1–5 Cr", min: 1, max: 5, opportunities: 0, value: 0 },
      { name: "5–10 Cr", min: 5, max: 10, opportunities: 0, value: 0 },
      { name: "10–15 Cr", min: 10, max: 15, opportunities: 0, value: 0 },
      { name: "15–20 Cr", min: 15, max: 20, opportunities: 0, value: 0 },
      { name: ">20 Cr", min: 20, max: Infinity, opportunities: 0, value: 0 },
    ];

    filteredOpportunities.forEach((row) => {
      const value = getOpportunityValueCrores(row);
      const bucket = buckets.find((item) => value >= item.min && value < item.max);
      if (bucket) {
        bucket.opportunities += 1;
        bucket.value += value;
      }
    });

    return buckets;
  }, [filteredOpportunities]);

  /* =======================================================
     PROCESS DURATION DATA
  ======================================================= */

  const processDurationData =
    useMemo(() => {
      const fields = [
        {
          name: "Created → RFQ",
          key:
            "Days: Created to RFQ Received (G&AT)",
        },
        {
          name: "Solution Request → Received",
          key:
            "Days: Solution Request to Solution Received (AY&AW)",
        },
        {
          name: "Solution Received → Approval",
          key:
            "Days: solution Received to BF Approval (BA&AY)",
        },
        {
          name: "RFQ Target → Proposal",
          key:
            "Days: Proposal Submission to RFQ Submission target date (BB&AU)",
        },
        {
          name: "Proposal → Won",
          key:
            "Days: Proposal Submission to Date Won (BB&BG)",
        },
      ];

      return fields.map(
        (field) => {
          const values =
            filteredOpportunities
              .map((row) =>
                number(
                  row[field.key]
                )
              )
              .filter(
                (value) =>
                  value > 0
              );

          const average =
            values.length
              ? values.reduce(
                  (a, b) =>
                    a + b,
                  0
                ) /
                values.length
              : 0;

          const maximum =
            values.length
              ? Math.max(
                  ...values
                )
              : 0;

          return {
            name: field.name,
            average,
            maximum,
            count: values.length,
          };
        }
      );
    }, [filteredOpportunities]);

  /* =======================================================
     PROPOSAL DELAY DATA
  ======================================================= */

  const proposalDelayData =
    useMemo(() => {
      let onTime = 0;
      let delayed = 0;

      filteredOpportunities.forEach(
        (row) => {
          const delay =
            number(
              row[
                "Delay in Proposal Submission Date (AU&BB)"
              ]
            );

          if (delay <= 0) {
            onTime++;
          } else {
            delayed++;
          }
        }
      );

      return [
        {
          name: "On Time",
          opportunities: onTime,
        },
        {
          name: "Delayed",
          opportunities: delayed,
        },
      ];
    }, [filteredOpportunities]);

  /* =======================================================
     TOP OPPORTUNITIES
  ======================================================= */

  const topOpportunities =
    useMemo(() => {
      return [
        ...filteredOpportunities,
      ]
        .sort(
          (a, b) =>
            getOpportunityValue(
              b
            ) -
            getOpportunityValue(
              a
            )
        )
        .slice(0, 10);
    }, [filteredOpportunities]);

  /* =======================================================
     AT RISK
  ======================================================= */

  const atRiskOpportunities =
    useMemo(() => {
      return [
        ...filteredOpportunities,
      ]
        .filter(
          (row) =>
            getAge(row) >
            ageCritical
        )
        .sort(
          (a, b) =>
            getAge(b) -
            getAge(a)
        )
        .slice(0, 10);
    }, [
      filteredOpportunities,
      ageCritical,
    ]);

  /* =======================================================
     CLEAR FILTERS
  ======================================================= */

  function clearFilters() {
    setSearch("");
    setOutcomeFilter([]);
    setStageFilter([]);
    setOwnerFilter([]);
    setPcsVerticalFilter([]);
    setIndustryFilter([]);
    setRegionFilter([]);
    setAgeFilter([]);
    setWeekFilter([]);
    setMonthFilter([]);
    setYearFilter([]);
    setQuarterFilter([]);
  }

  const hasFilters =
    search || outcomeFilter.length || stageFilter.length || ownerFilter.length || pcsVerticalFilter.length ||
    industryFilter.length || regionFilter.length || ageFilter.length || weekFilter.length ||
    monthFilter.length || yearFilter.length || quarterFilter.length;


  /* =======================================================
     EMPTY STATE
  ======================================================= */

  if (!opportunities.length) {
    return (
      <div className="p-8">
        <div className="bg-white border border-slate-200 rounded-2xl p-16 text-center">
          <BriefcaseBusiness
            size={40}
            className="mx-auto text-slate-300"
          />

          <h2 className="text-xl font-bold text-slate-900 mt-5">
            No opportunity data found
          </h2>

          <p className="text-slate-400 mt-2">
            The workbook was loaded,
            but no opportunity records
            were found.
          </p>
        </div>
      </div>
    );
  }

  /* =======================================================
     PAGE
  ======================================================= */

  return (
    <div className="p-8 space-y-6">

      {/* ===================================================
          HEADER
      =================================================== */}

      <SectionHeader
        title="Opportunity Intelligence"
        subtitle={`${filteredOpportunities.length} of ${opportunities.length} opportunities`}
        action={
          <div className="flex items-center gap-3">
          <OBTargetUploadButton />
          <ExcelExportButton
            fileName="opportunities-dashboard.xlsx"
            sections={[
              { key: "records", label: "Filtered Opportunity Records", rows: filteredOpportunities },
              { key: "kpis", label: "Opportunity KPI Summary", rows: [metrics] },
              { key: "outcomes", label: "Outcome Summary", rows: outcomeData },
              { key: "stages", label: "Opportunity Stage Summary", rows: stageData },
              { key: "visible-stages", label: "Visible Pipeline Stage Chart", rows: visibleStageData },
              { key: "owner-stage", label: "Assigned To by Opportunity Stage", rows: ownerStageData.rows },
              { key: "owners", label: "Representatives", rows: representativeData },
              { key: "owner-performance", label: "Sales Owner Performance", rows: ownerData },
              { key: "verticals", label: "PCS Vertical Summary", rows: pcsVerticalData },
              { key: "regions", label: "Regional Summary", rows: regionData },
              { key: "monthly", label: "Monthly Opportunity Creation", rows: monthlyData },
              { key: "weekly", label: "Weekly Opportunity Creation", rows: weeklyData },
              { key: "age", label: "Opportunity Age Distribution", rows: ageData },
              { key: "value-buckets", label: "Value Buckets", rows: valueBucketData },
              { key: "process-duration", label: "Process Duration", rows: processDurationData },
              { key: "proposal-delay", label: "Proposal Delay", rows: proposalDelayData },
              { key: "top-opportunities", label: "Top Opportunities", rows: topOpportunities },
              { key: "at-risk", label: "At Risk Opportunities", rows: atRiskOpportunities },
              { key: "ob-kpis", label: "OB Target KPI Summary", rows: obExportData.kpis },
              { key: "ob-quarterly", label: "OB Quarterly Target vs Achievement", rows: obExportData.quarterly },
              { key: "ob-annual", label: "OB Annual Target vs Achievement", rows: obExportData.annual },
              { key: "ob-detail", label: "OB Detailed Target vs Achievement", rows: obExportData.detail },
              { key: "monthly-performance", label: "Monthly Opportunity Performance", rows: visibleMonthlyData },
              { key: "monthly-outcomes", label: "Monthly Outcome Value", rows: visibleOutcomeMonthlyData },
              { key: "weekly-chart", label: "Weekly Opportunity Creation", rows: visibleWeeklyData },
              { key: "vertical-chart", label: "Pipeline by PCS Vertical", rows: pcsVerticalData },
              { key: "region-chart", label: "Regional Opportunity Analysis", rows: visibleRegionData },
              { key: "aging-chart", label: "Aging Risk Monitor", rows: ageData },
              { key: "representatives-table", label: "Representatives by PCS Vertical", rows: representativeData },
              { key: "opportunity-register", label: "Opportunity Register", rows: filteredOpportunities },
            ]}
          />
          </div>
        }
      />

      {/* ===================================================
          FILTER BAR
      =================================================== */}

      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
        <div className="flex flex-wrap gap-3">
          <div className="relative flex-1 min-w-[240px]">
            <Search size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search opportunity, customer or ID..."
              className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 text-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
            />
          </div>

          <MultiSelectFilter label="outcomes" options={filterOptions.outcomes} selected={outcomeFilter} onChange={setOutcomeFilter} open={openFilter} setOpen={setOpenFilter} />
          <MultiSelectFilter label="stages" options={filterOptions.stages} selected={stageFilter} onChange={setStageFilter} open={openFilter} setOpen={setOpenFilter} />
          <MultiSelectFilter label="owners" options={filterOptions.owners} selected={ownerFilter} onChange={setOwnerFilter} open={openFilter} setOpen={setOpenFilter} />
          <MultiSelectFilter label="PCS Vertical" options={filterOptions.pcsVerticals} selected={pcsVerticalFilter} onChange={setPcsVerticalFilter} open={openFilter} setOpen={setOpenFilter} />
          <MultiSelectFilter label="industries" options={filterOptions.industries} selected={industryFilter} onChange={setIndustryFilter} open={openFilter} setOpen={setOpenFilter} />
          <MultiSelectFilter label="regions" options={filterOptions.regions} selected={regionFilter} onChange={setRegionFilter} open={openFilter} setOpen={setOpenFilter} />
          <MultiSelectFilter label="ages" options={filterOptions.ages} selected={ageFilter} onChange={setAgeFilter} open={openFilter} setOpen={setOpenFilter} />
          <MultiSelectFilter label="weeks" options={filterOptions.weeks} selected={weekFilter} onChange={setWeekFilter} open={openFilter} setOpen={setOpenFilter} />
          <MultiSelectFilter label="months" options={filterOptions.months} selected={monthFilter} onChange={setMonthFilter} open={openFilter} setOpen={setOpenFilter} />
          <MultiSelectFilter label="years" options={filterOptions.years} selected={yearFilter} onChange={setYearFilter} open={openFilter} setOpen={setOpenFilter} />
          <MultiSelectFilter label="fiscal quarters" options={filterOptions.quarters} selected={quarterFilter} onChange={setQuarterFilter} open={openFilter} setOpen={setOpenFilter} />

          {hasFilters && (
            <button onClick={clearFilters} className="flex items-center gap-2 px-3 py-2.5 rounded-xl text-sm text-rose-600 bg-rose-50 hover:bg-rose-100">
              <X size={15} /> Clear
            </button>
          )}
        </div>
      </div>

      {/* ===================================================
          KPI GRID
      =================================================== */}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-5">

        <KPI
          title="Pipeline Value"
          value={formatValue(
            metrics.pipelineValue,
            currency,
            valueDisplay
          )}
          subtitle="Total annual contract value"
          icon={IndianRupee}
          iconClass="bg-indigo-50 text-indigo-600"
        />

        <KPI
          title="Opportunities"
          value={metrics.total}
          subtitle="Current records"
          icon={BriefcaseBusiness}
          iconClass="bg-violet-50 text-violet-600"
        />

        <KPI
          title="Won"
          value={metrics.won}
          subtitle={formatValue(
            metrics.wonValue,
            currency,
            valueDisplay
          )}
          icon={Trophy}
          iconClass="bg-emerald-50 text-emerald-600"
        />

        <KPI
          title="Active Pipeline"
          value={metrics.active}
          subtitle={formatValue(
            metrics.activeValue,
            currency,
            valueDisplay
          )}
          icon={TrendingUp}
          iconClass="bg-cyan-50 text-cyan-600"
        />

        <KPI
          title="Aging Risk"
          value={metrics.atRisk}
          subtitle={`Above ${ageCritical} days`}
          icon={AlertTriangle}
          iconClass="bg-rose-50 text-rose-600"
        />

        <KPI
          title="Win Rate"
          value={`${metrics.winRate.toFixed(
            1
          )}%`}
          subtitle="Won / total opportunities"
          icon={Target}
          iconClass="bg-emerald-50 text-emerald-600"
        />

        <KPI
          title="Won/Lost Rate"
          value={`${metrics.wonLossRate.toFixed(
            1
          )}%`}
          subtitle="Won / Won + Lost"
          icon={BarChart3}
          iconClass="bg-blue-50 text-blue-600"
        />

        <KPI
          title="Average Value"
          value={formatValue(
            metrics.averageValue,
            currency,
            valueDisplay
          )}
          subtitle="Per opportunity"
          icon={IndianRupee}
          iconClass="bg-amber-50 text-amber-600"
        />

        <KPI
          title="Average Age"
          value={`${metrics.averageAge.toFixed(
            0
          )} days`}
          subtitle="Opportunity age"
          icon={Clock3}
          iconClass="bg-orange-50 text-orange-600"
        />

        <KPI
          title="Proposal Delay"
          value={`${metrics.averageProposalDelay.toFixed(
            1
          )} days`}
          subtitle="Average submission delay"
          icon={Timer}
          iconClass="bg-fuchsia-50 text-fuchsia-600"
        />

      </div>

      <OrderBookTargetSection opportunities={filteredOpportunities} quarterFilter={quarterFilter} ownerFilter={ownerFilter} pcsVerticalFilter={pcsVerticalFilter} compactOnly />

      {/* ===================================================
          HIGH VALUE
      =================================================== */}

      {highValueThreshold > 0 && (
        <div className="flex items-center justify-between px-4 py-3 rounded-xl bg-indigo-50 border border-indigo-100">

          <div className="flex items-center gap-2">

            <IndianRupee
              size={16}
              className="text-indigo-600"
            />

            <p className="text-sm text-indigo-800">
              <span className="font-semibold">
                High-value threshold:
              </span>{" "}
              {formatValue(
                highValueThresholdAmount,
                currency,
                valueDisplay
              )}
            </p>

          </div>

          <p className="text-sm font-semibold text-indigo-700">
            {metrics.highValue} opportunities
          </p>

        </div>
      )}

      {/* ===================================================
          TOP STAGE TABLES + REPRESENTATIVES
      =================================================== */}

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-5 items-stretch">

        {/* LEFT: both tables are allowed to grow naturally so no rows are clipped */}
        <div className="flex flex-col gap-5 min-w-0">

          {/* ===================================================
              OPPORTUNITY STAGE SUMMARY
          =================================================== */}
          <ChartCard
            title="Opportunity Stage Summary"
            subtitle="Opportunity value and count by stage — values in Cr."
          >
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="bg-slate-50">
                    <th className="w-[50%] text-left px-3 py-2.5 font-semibold text-slate-600 border border-slate-200">Opportunity Stage</th>
                    <th className="w-[25%] text-right px-3 py-2.5 font-semibold text-slate-600 border border-slate-200">Value</th>
                    <th className="w-[25%] text-right px-3 py-2.5 font-semibold text-slate-600 border border-slate-200">Count</th>
                  </tr>
                </thead>
                <tbody>
                  {stageData.map((item) => (
                    <tr key={item.name} className="hover:bg-slate-50">
                      <td className="px-3 py-2 font-medium text-slate-700 border border-slate-200">{item.name}</td>
                      <td className="px-3 py-2 text-right font-semibold text-slate-800 border border-slate-200">
                        {Number(item.value) > 0 ? Number(item.value).toFixed(2) : ""}
                      </td>
                      <td className="px-3 py-2 text-right font-semibold text-slate-700 border border-slate-200">
                        {Number(item.opportunities) > 0 ? Number(item.opportunities).toLocaleString("en-IN") : ""}
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-slate-50 font-bold">
                    <td className="px-3 py-2.5 text-slate-800 border border-slate-200">Grand Total</td>
                    <td className="px-3 py-2.5 text-right text-slate-800 border border-slate-200">
                      {stageData.reduce((sum, item) => sum + (Number(item.value) || 0), 0).toFixed(2)}
                    </td>
                    <td className="px-3 py-2.5 text-right text-slate-800 border border-slate-200">
                      {stageData.reduce((sum, item) => sum + (Number(item.opportunities) || 0), 0).toLocaleString("en-IN")}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </ChartCard>

          {/* ===================================================
              PCS VERTICAL × REPRESENTATIVE VALUE TABLE
          =================================================== */}
          <ChartCard
            title="Representatives"
            subtitle="PCS Vertical × assigned representative — values in Cr."
          >
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="bg-slate-50">
                    <th className="w-[34%] text-left px-3 py-2.5 font-semibold text-slate-600 border border-slate-200">PCS Vertical</th>
                    <th className="w-[46%] text-left px-3 py-2.5 font-semibold text-slate-600 border border-slate-200">Representatives</th>
                    <th className="w-[20%] text-right px-3 py-2.5 font-semibold text-slate-600 border border-slate-200">Value</th>
                  </tr>
                </thead>
                <tbody>
                  {representativeData.map((item) => (
                    <tr key={item.vertical} className="hover:bg-slate-50">
                      <td className="px-3 py-2 font-medium text-slate-700 border border-slate-200 whitespace-nowrap">{item.vertical}</td>
                      <td className="px-3 py-2 text-slate-700 border border-slate-200 whitespace-nowrap">{item.representatives}</td>
                      <td className="px-3 py-2 text-right font-semibold text-slate-800 border border-slate-200">
                        {item.value > 0 ? item.value.toFixed(2) : ""}
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-slate-50 font-bold">
                    <td className="px-3 py-2.5 text-slate-800 border border-slate-200" colSpan={2}>Grand Total</td>
                    <td className="px-3 py-2.5 text-right text-slate-800 border border-slate-200">
                      {representativeData.reduce((sum, item) => sum + (Number(item.value) || 0), 0).toFixed(2)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </ChartCard>
        </div>

        {/* ===================================================
            OWNER × STAGE VALUE TABLE
            No fixed-height viewport: every owner row is visible.
            Horizontal scrolling is retained because the stage columns
            are intentionally wide enough to remain readable.
        =================================================== */}
        <ChartCard
          className="h-full"
          title="Assigned To × Opportunity Stage"
          subtitle="Values in Cr. by assigned owner and opportunity stage"
        >
          <div className="overflow-x-auto rounded-xl border border-slate-200 h-full">
            <table className="w-full min-w-[1080px] text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50">
                  <th className="sticky left-0 z-10 min-w-[145px] bg-slate-50 text-left px-4 py-3 font-semibold text-slate-600 border border-slate-200">Assigned To</th>
                  {ownerStageData.stages.map((stage) => (
                    <th key={stage} className="min-w-[105px] text-right px-3 py-2.5 font-semibold text-slate-600 whitespace-nowrap border border-slate-200">{stage}</th>
                  ))}
                  <th className="min-w-[110px] text-right px-3 py-2.5 font-bold text-slate-700 whitespace-nowrap border border-slate-200">Grand Total</th>
                </tr>
              </thead>
              <tbody>
                {ownerStageData.rows.map((row) => (
                  <tr key={row.name} className="hover:bg-slate-50">
                    <td className="sticky left-0 z-[5] bg-white px-3 py-2 font-semibold text-slate-700 whitespace-nowrap border border-slate-200">{row.name}</td>
                    {ownerStageData.stages.map((stage) => {
                      const value = Number(row[stage]) || 0;
                      return (
                        <td key={stage} className="min-w-[105px] px-3 py-2 text-right text-slate-700 whitespace-nowrap border border-slate-200">
                          {value > 0 ? value.toFixed(2) : ""}
                        </td>
                      );
                    })}
                    <td className="min-w-[110px] px-3 py-2 text-right font-semibold text-slate-800 whitespace-nowrap border border-slate-200">
                      {Number(row.total) > 0 ? Number(row.total).toFixed(2) : ""}
                    </td>
                  </tr>
                ))}
                <tr className="bg-slate-50 font-bold">
                  <td className="sticky left-0 z-[5] bg-slate-50 px-3 py-2.5 text-slate-800 border border-slate-200">Grand Total</td>
                  {ownerStageData.stages.map((stage) => {
                    const total = ownerStageData.rows.reduce((sum, row) => sum + (Number(row[stage]) || 0), 0);
                    return (
                      <td key={stage} className="min-w-[105px] px-3 py-2.5 text-right text-slate-800 whitespace-nowrap border border-slate-200">
                        {total > 0 ? total.toFixed(2) : ""}
                      </td>
                    );
                  })}
                  <td className="min-w-[110px] px-3 py-2.5 text-right text-slate-900 whitespace-nowrap border border-slate-200">
                    {ownerStageData.rows.reduce((sum, row) => sum + (Number(row.total) || 0), 0).toFixed(2)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </ChartCard>

      </div>

      <OrderBookTargetSection opportunities={filteredOpportunities} quarterFilter={quarterFilter} ownerFilter={ownerFilter} pcsVerticalFilter={pcsVerticalFilter} onExportData={setObExportData} />

      {/* ===================================================
          PIPELINE BY STAGE
      =================================================== */}

      <ChartCard
        title="Pipeline by Stage"
        subtitle="Opportunity count versus value"
      >
        <div className="h-[390px]">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={visibleStageData} margin={{ top: 52, right: 20, left: 10, bottom: 65 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
              <XAxis dataKey="name" axisLine={false} tickLine={false} interval={0} angle={-25} textAnchor="end" height={80} tick={{ fontSize: 10, fill: "#64748b" }} />
              <YAxis yAxisId="value" domain={fixedChartDomain(stageData, "value")} axisLine={false} tickLine={false} tickFormatter={(value) => formatChartValue(value, currency, valueDisplay)} />
              <YAxis yAxisId="count" domain={fixedChartDomain(stageData, "opportunities")} orientation="right" axisLine={false} tickLine={false} />
              <Tooltip content={<ChartTooltip currency={currency} valueDisplay={valueDisplay} />} />
              <Legend />
              <Bar yAxisId="value" dataKey="value" name="Value" fill="#6366f1" radius={[5,5,0,0]}>
                <LabelList content={(props) => <ValueLabel {...props} currency={currency} display={valueDisplay} />} />
              </Bar>
              <Bar yAxisId="count" dataKey="opportunities" name="Opportunities" fill="#06b6d4" radius={[5,5,0,0]}>
                <LabelList content={(props) => <CountLabel {...props} />} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
        <ChartRangeSlider data={stageData} startIndex={pipelineStageRange[0]} endIndex={pipelineStageRange[1]} onChange={(start, end) => setPipelineStageRange([start, end])} minVisible={1} />
      </ChartCard>

      {/* ===================================================
          OWNER × STAGE VALUE GRAPH
      =================================================== */}

      <ChartCard
        title="Assigned To × Opportunity Stage"
        subtitle="Stacked value in Crores by owner and stage"
      >
        <div style={{ height: `${Math.max(560, Math.min(980, ownerStageData.rows.length * 46 + 110))}px` }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={ownerStageData.rows}
              layout="vertical"
              barGap={10}
              barCategoryGap="18%"
              margin={{ top: 12, right: 34, left: 92, bottom: 18 }}
            >
              <CartesianGrid
                strokeDasharray="3 3"
                horizontal={false}
                stroke="#e2e8f0"
              />

              <XAxis
                type="number"
                domain={[
                  0,
                  (dataMax) => Math.max(Number(dataMax) * 1.06, 1)
                ]}
                axisLine={false}
                tickLine={false}
                tickFormatter={(value) =>
                  formatChartValue(value, currency, valueDisplay)
                }
              />

              <YAxis
                type="category"
                dataKey="name"
                width={92}
                axisLine={false}
                tickLine={false}
                tick={{ fontSize: 12, fill: "#475569", fontWeight: 500 }}
              />

              <Tooltip
                content={
                  <ChartTooltip
                    currency={currency}
                    valueDisplay={valueDisplay}
                  />
                }
              />

              <Legend
                wrapperStyle={{
                  fontSize: 12,
                  fontWeight: 500,
                  paddingTop: 8
                }}
              />

              {ownerStageData.stages.map((stage, index) => (
                <Bar
                  key={stage}
                  dataKey={stage}
                  stackId="ownerStage"
                  name={stage}
                  fill={
                    [
                      "#6366f1",
                      "#06b6d4",
                      "#10b981",
                      "#f59e0b",
                      "#8b5cf6",
                      "#f43f5e",
                      "#14b8a6",
                      "#64748b"
                    ][index % 8]
                  }
                  radius={index === ownerStageData.stages.length - 1 ? [0, 5, 5, 0] : 0}
                  isAnimationActive={false}
                >
                  <LabelList
                    content={(props) => {
                      const { x, y, width, height, value } = props;
                      const numeric = Number(value) || 0;

                      // Keep labels inside meaningful segments only. Very tiny
                      // segments remain visible by color without creating
                      // unreadable/overlapping text.
                      if (
                        !numeric ||
                        Number(width) < 32 ||
                        Number(height) < 18
                      ) {
                        return null;
                      }

                      return (
                        <text
                          x={Number(x) + Number(width) / 2}
                          y={Number(y) + Number(height) / 2}
                          textAnchor="middle"
                          dominantBaseline="middle"
                          fill="#ffffff"
                          fontSize={10}
                          fontWeight={700}
                        >
                          {numeric.toFixed(2)}
                        </text>
                      );
                    }}
                  />
                </Bar>
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      </ChartCard>

      {/* ===================================================
          WEEKLY ANALYSIS
      =================================================== */}

      <ChartCard
        title="Weekly Opportunity Creation"
        subtitle="Latest opportunity weeks"
      >

        <div className="h-[380px]">

          <ResponsiveContainer
            width="100%"
            height="100%"
          >

            <BarChart
              data={visibleWeeklyData}
              margin={{
                top: 52,
                right: 20,
                left: 10,
                bottom: 30,
              }}
            >

              <CartesianGrid
                strokeDasharray="3 3"
                vertical={false}
                stroke="#e2e8f0"
              />

              <XAxis
                dataKey="name"
                axisLine={false}
                tickLine={false}
                angle={-20}
                textAnchor="end"
                height={60}
                tick={{
                  fontSize: 10,
                  fill: "#64748b",
                }}
              />

              <YAxis
                yAxisId="value"
                domain={fixedChartDomain(weeklyData, "value")}
                axisLine={false}
                tickLine={false}
                tickFormatter={(value) =>
                  formatChartValue(
                    value,
                    currency,
                    valueDisplay
                  )
                }
              />

              <YAxis
                yAxisId="count"
                domain={fixedChartDomain(weeklyData, "opportunities")}
                orientation="right"
                axisLine={false}
                tickLine={false}
              />

              <Tooltip
                content={
                  <ChartTooltip
                    currency={currency}
                    valueDisplay={valueDisplay}
                  />
                }
              />

              <Legend />

              <Bar
                yAxisId="value"
                dataKey="value"
                name="Value"
                fill="#4f46e5"
              >

                <LabelList
                  content={(props) => (
                    <ValueLabel
                      {...props}
                      currency={currency}
                      display={valueDisplay}
                    />
                  )}
                />

              </Bar>

              <Bar
                yAxisId="count"
                dataKey="opportunities"
                name="Opportunities"
                fill="#22c55e"
              >

                <LabelList
                  content={(props) => (
                    <CountLabel
                      {...props}
                    />
                  )}
                />

              </Bar>
            </BarChart>

          </ResponsiveContainer>

        </div>


        <ChartRangeSlider
          data={weeklyData}
          startIndex={weeklyRange[0]}
          endIndex={weeklyRange[1]}
          onChange={(start, end) => setWeeklyRange([start, end])}
          minVisible={1}
        />
      </ChartCard>

      {/* ===================================================
          MONTHLY DOUBLE BAR
      =================================================== */}

      <ChartCard
        title="Monthly Opportunity Performance"
        subtitle="Opportunity count and annual contract value by month"
      >
        <div className="h-[410px]">

          <ResponsiveContainer
            width="100%"
            height="100%"
          >
            <BarChart
              data={visibleMonthlyData}
              margin={{
                top: 52,
                right: 20,
                left: 10,
                bottom: 20,
              }}
            >

              <CartesianGrid
                strokeDasharray="3 3"
                vertical={false}
                stroke="#e2e8f0"
              />

              <XAxis
                dataKey="name"
                axisLine={false}
                tickLine={false}
                tick={{
                  fontSize: 11,
                  fill: "#64748b",
                }}
              />

              <YAxis
                yAxisId="value"
                domain={fixedChartDomain(monthlyData, "value")}
                axisLine={false}
                tickLine={false}
                tickFormatter={(value) =>
                  formatChartValue(
                    value,
                    currency,
                    valueDisplay
                  )
                }
              />

              <YAxis
                yAxisId="count"
                domain={fixedChartDomain(monthlyData, "opportunities")}
                orientation="right"
                axisLine={false}
                tickLine={false}
              />

              <Tooltip
                content={
                  <ChartTooltip
                    currency={currency}
                    valueDisplay={valueDisplay}
                  />
                }
              />

              <Legend />

              <Bar
                yAxisId="value"
                dataKey="value"
                name="Value"
                fill="#6366f1"
                radius={[
                  6,
                  6,
                  0,
                  0,
                ]}
              >
                <LabelList
                  content={(props) => (
                    <ValueLabel
                      {...props}
                      currency={currency}
                      display={valueDisplay}
                    />
                  )}
                />
              </Bar>

              <Bar
                yAxisId="count"
                dataKey="opportunities"
                name="Opportunities"
                fill="#06b6d4"
                radius={[
                  6,
                  6,
                  0,
                  0,
                ]}
              >
                <LabelList
                  content={(props) => (
                    <CountLabel
                      {...props}
                    />
                  )}
                />
              </Bar>
            </BarChart>
          </ResponsiveContainer>

        </div>

        <ChartRangeSlider
          data={monthlyData}
          startIndex={monthlyRange[0]}
          endIndex={monthlyRange[1]}
          onChange={(start, end) => setMonthlyRange([start, end])}
          minVisible={1}
        />
      </ChartCard>

      {/* ===================================================
          MONTHLY OUTCOME VALUE
      =================================================== */}

      <ChartCard
        title="Monthly Outcome Value"
        subtitle="Double-bar comparison of won value versus active pipeline"
      >
        <div className="h-[410px]">

          <ResponsiveContainer
            width="100%"
            height="100%"
          >
            <BarChart
              data={visibleOutcomeMonthlyData}
              margin={{
                top: 52,
                right: 20,
                left: 10,
                bottom: 20,
              }}
            >

              <CartesianGrid
                strokeDasharray="3 3"
                vertical={false}
                stroke="#e2e8f0"
              />

              <XAxis
                dataKey="name"
                axisLine={false}
                tickLine={false}
                tick={{
                  fontSize: 11,
                  fill: "#64748b",
                }}
              />

              <YAxis
                domain={fixedChartDomain(monthlyData, ["wonValue", "activeValue"])}
                axisLine={false}
                tickLine={false}
                tickFormatter={(value) =>
                  formatChartValue(
                    value,
                    currency,
                    valueDisplay
                  )
                }
              />

              <Tooltip
                content={
                  <ChartTooltip
                    currency={currency}
                    valueDisplay={valueDisplay}
                  />
                }
              />

              <Legend />

              <Bar
                dataKey="wonValue"
                name="Won Value"
                fill="#10b981"
                radius={[
                  6,
                  6,
                  0,
                  0,
                ]}
              >
                <LabelList
                  content={(props) => (
                    <ValueLabel
                      {...props}
                      currency={currency}
                      display={valueDisplay}
                    />
                  )}
                />
              </Bar>

              <Bar
                dataKey="activeValue"
                name="Active Value"
                fill="#6366f1"
                radius={[
                  6,
                  6,
                  0,
                  0,
                ]}
              >
                <LabelList
                  content={(props) => (
                    <ValueLabel
                      {...props}
                      currency={currency}
                      display={valueDisplay}
                    />
                  )}
                />
              </Bar>

            </BarChart>
          </ResponsiveContainer>

        </div>


        <ChartRangeSlider
          data={monthlyData}
          startIndex={outcomeMonthlyRange[0]}
          endIndex={outcomeMonthlyRange[1]}
          onChange={(start, end) => setOutcomeMonthlyRange([start, end])}
          minVisible={1}
        />
      </ChartCard>

      <div className="grid grid-cols-1 gap-5">

        <ChartCard
          title="Opportunity Outcomes"
          subtitle="Count and distribution"
        >

          <div className="h-[430px]">

            <ResponsiveContainer
              width="100%"
              height="100%"
            >

              <PieChart>

                <Pie
                  data={outcomeData}
                  dataKey="opportunities"
                  nameKey="name"
                  cx="50%"
                  cy="45%"
                  innerRadius={88}
                  outerRadius={145}
                  paddingAngle={3}
                  label={PieCountLabel}
                  labelLine={false}
                >

                  {outcomeData.map(
                    (item, index) => (
                      <Cell
                        key={item.name}
                        fill={[
                          "#10b981",
                          "#6366f1",
                          "#f43f5e",
                          "#f59e0b",
                        ][
                          index %
                            4
                        ]}
                      />
                    )
                  )}

                </Pie>

                <Tooltip />

                <Legend
                  verticalAlign="bottom"
                />

              </PieChart>

            </ResponsiveContainer>

          </div>

        </ChartCard>


      </div>

      {/* ===================================================
          OWNER + PCS VERTICAL
      =================================================== */}

      <div className="grid grid-cols-1 gap-5">

        <ChartCard
          title="Pipeline by PCS Vertical"
          subtitle="Value and opportunity count by PCS Vertical"
        >

          <div style={{ height: `${Math.max(420, Math.min(620, pcsVerticalData.length * 34 + 110))}px` }}>

            <ResponsiveContainer
              width="100%"
              height="100%"
            >

              <BarChart
                data={pcsVerticalData}
                layout="vertical"
                barGap={6}
                margin={{
                  top: 15,
                  right: 78,
                  left: 8,
                  bottom: 15,
                }}
              >

                <CartesianGrid
                  strokeDasharray="3 3"
                  horizontal={false}
                  stroke="#e2e8f0"
                />

                <XAxis
                  xAxisId="value"
                  type="number"
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(value) =>
                    formatChartValue(
                      value,
                      currency,
                      valueDisplay
                    )
                  }
                />

                <XAxis
                  xAxisId="count"
                  type="number"
                  orientation="top"
                  axisLine={false}
                  tickLine={false}
                  tick={false}
                  hide
                />

                <YAxis
                  type="category"
                  dataKey="name"
                  width={135}
                  axisLine={false}
                  tickLine={false}
                  tick={{
                    fontSize: 13,
                    fill: "#475569",
                    fontWeight: 500,
                  }}
                />

                <Tooltip
                  content={
                    <ChartTooltip
                      currency={currency}
                      valueDisplay={valueDisplay}
                    />
                  }
                />

                <Legend wrapperStyle={{ fontSize: 14, fontWeight: 500 }} />

                <Bar
                  xAxisId="value"
                  dataKey="value"
                  name="Value"
                  fill="#06b6d4"
                  radius={[0, 6, 6, 0]}
                >
                  <LabelList
                    content={(props) => (
                      <HorizontalValueLabel
                        {...props}
                        currency={currency}
                        display={valueDisplay}
                      />
                    )}
                  />
                </Bar>

                <Bar
                  xAxisId="count"
                  dataKey="opportunities"
                  name="Count"
                  fill="#14b8a6"
                  radius={[0, 6, 6, 0]}
                >
                  <LabelList
                    content={(props) => (
                      <HorizontalCountLabel
                        {...props}
                      />
                    )}
                  />
                </Bar>

              </BarChart>

            </ResponsiveContainer>

          </div>

        </ChartCard>

        <ChartCard
          title="Sales Owner Performance"
          subtitle="Value and opportunity count"
        >

          <div style={{ height: `${Math.max(420, Math.min(620, ownerData.length * 34 + 110))}px` }}>

            <ResponsiveContainer
              width="100%"
              height="100%"
            >

              <BarChart
                data={ownerData}
                layout="vertical"
                barGap={6}
                margin={{
                  top: 15,
                  right: 78,
                  left: 8,
                  bottom: 15,
                }}
              >

                <CartesianGrid
                  strokeDasharray="3 3"
                  horizontal={false}
                  stroke="#e2e8f0"
                />

                <XAxis
                  xAxisId="value"
                  type="number"
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(value) =>
                    formatChartValue(
                      value,
                      currency,
                      valueDisplay
                    )
                  }
                />

                <XAxis
                  xAxisId="count"
                  type="number"
                  orientation="top"
                  axisLine={false}
                  tickLine={false}
                  tick={false}
                  hide
                />

                <YAxis
                  type="category"
                  dataKey="name"
                  width={135}
                  axisLine={false}
                  tickLine={false}
                  tick={{
                    fontSize: 13,
                    fill: "#475569",
                    fontWeight: 500,
                  }}
                />

                <Tooltip
                  content={
                    <ChartTooltip
                      currency={currency}
                      valueDisplay={valueDisplay}
                    />
                  }
                />

                <Legend wrapperStyle={{ fontSize: 14, fontWeight: 500 }} />

                <Bar
                  xAxisId="value"
                  dataKey="value"
                  name="Value"
                  fill="#8b5cf6"
                  radius={[0, 6, 6, 0]}
                >
                  <LabelList
                    content={(props) => (
                      <HorizontalValueLabel
                        {...props}
                        currency={currency}
                        display={valueDisplay}
                      />
                    )}
                  />
                </Bar>

                <Bar
                  xAxisId="count"
                  dataKey="opportunities"
                  name="Count"
                  fill="#06b6d4"
                  radius={[0, 6, 6, 0]}
                >
                  <LabelList
                    content={(props) => (
                      <HorizontalCountLabel
                        {...props}
                      />
                    )}
                  />
                </Bar>

              </BarChart>

            </ResponsiveContainer>

          </div>

        </ChartCard>

      </div>

      {/* ===================================================
          REGION
      =================================================== */}

      <ChartCard
        title="Regional Opportunity Analysis"
        subtitle="Pipeline value versus opportunity count"
      >

        <div className="h-[380px]">

          <ResponsiveContainer
            width="100%"
            height="100%"
          >

            <BarChart
              data={visibleRegionData}
              margin={{
                top: 52,
                right: 20,
                left: 10,
                bottom: 30,
              }}
            >

              <CartesianGrid
                strokeDasharray="3 3"
                vertical={false}
                stroke="#e2e8f0"
              />

              <XAxis
                dataKey="name"
                axisLine={false}
                tickLine={false}
              />

              <YAxis
                yAxisId="value"
                domain={fixedChartDomain(regionData, "value")}
                axisLine={false}
                tickLine={false}
                tickFormatter={(value) =>
                  formatChartValue(
                    value,
                    currency,
                    valueDisplay
                  )
                }
              />

              <YAxis
                yAxisId="count"
                domain={fixedChartDomain(regionData, "opportunities")}
                orientation="right"
                axisLine={false}
                tickLine={false}
              />

              <Tooltip
                content={
                  <ChartTooltip
                    currency={currency}
                    valueDisplay={valueDisplay}
                  />
                }
              />

              <Legend />

              <Bar
                yAxisId="value"
                dataKey="value"
                name="Value"
                fill="#6366f1"
              >
                <LabelList
                  content={(props) => (
                    <ValueLabel
                      {...props}
                      currency={currency}
                      display={valueDisplay}
                    />
                  )}
                />
              </Bar>

              <Bar
                yAxisId="count"
                dataKey="opportunities"
                name="Opportunities"
                fill="#14b8a6"
              >
                <LabelList
                  content={(props) => (
                    <CountLabel
                      {...props}
                    />
                  )}
                />
              </Bar>
            </BarChart>

          </ResponsiveContainer>

        </div>

        <ChartRangeSlider
          data={regionData}
          startIndex={regionalRange[0]}
          endIndex={regionalRange[1]}
          onChange={(start, end) => setRegionalRange([start, end])}
          minVisible={1}
        />
      </ChartCard>

      {/* ===================================================
          AGE ANALYSIS
      =================================================== */}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-stretch">

        <ChartCard
          className="min-w-0"
          title="Opportunity Aging"
          subtitle={`Count and value using ${ageWarning}/${ageCritical} day thresholds`}
        >
          <div className="h-[360px] min-h-0">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={ageData}
                margin={{ top: 52, right: 20, left: 10, bottom: 20 }}
              >
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="name" axisLine={false} tickLine={false} />
                <YAxis
                  yAxisId="value"
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(value) => formatChartValue(value, currency, valueDisplay)}
                />
                <YAxis yAxisId="count" orientation="right" axisLine={false} tickLine={false} />
                <Tooltip content={<ChartTooltip currency={currency} valueDisplay={valueDisplay} />} />
                <Legend />
                <Bar yAxisId="value" dataKey="value" name="Value" fill="#f59e0b" radius={[6, 6, 0, 0]}>
                  <LabelList
                    content={(props) => (
                      <ValueLabel {...props} currency={currency} display={valueDisplay} />
                    )}
                  />
                </Bar>
                <Bar yAxisId="count" dataKey="opportunities" name="Opportunities" fill="#f97316" radius={[6, 6, 0, 0]}>
                  <LabelList content={(props) => <CountLabel {...props} />} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </ChartCard>

        <ChartCard
          className="min-w-0"
          title="Proposal Submission Performance"
          subtitle="On-time versus delayed proposal submissions"
        >
          <div className="h-[300px] min-h-0">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={proposalDelayData}
                margin={{ top: 52, right: 20, left: 10, bottom: 20 }}
              >
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="name" axisLine={false} tickLine={false} />
                <YAxis axisLine={false} tickLine={false} />
                <Tooltip />
                <Bar dataKey="opportunities" name="Opportunities" fill="#14b8a6" radius={[6, 6, 0, 0]}>
                  <LabelList content={(props) => <CountLabel {...props} />} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-emerald-50 border border-emerald-100 px-4 py-3">
              <p className="text-xs font-medium text-emerald-600">On time</p>
              <p className="text-xl font-bold text-emerald-700 mt-0.5">
                {proposalDelayData?.find((item) => item.name === "On Time")?.opportunities ?? 0}
              </p>
            </div>
            <div className="rounded-xl bg-rose-50 border border-rose-100 px-4 py-3">
              <p className="text-xs font-medium text-rose-600">Delayed</p>
              <p className="text-xl font-bold text-rose-700 mt-0.5">
                {proposalDelayData?.find((item) => item.name === "Delayed")?.opportunities ?? 0}
              </p>
            </div>
          </div>
        </ChartCard>

        <div className="xl:col-span-2 min-w-0">
          <ChartCard
            title="Aging Risk Monitor"
            subtitle={`Top opportunities above ${ageCritical} days`}
            className="w-full"
          >
            <div className="max-h-[620px] overflow-y-auto pr-1">
              <div className="w-full min-w-0">
                <div className="grid grid-cols-[minmax(0,1fr)_120px_180px_190px] gap-4 px-5 py-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-500 sticky top-0 z-10">
                  <span>Opportunity</span>
                  <span className="text-right">Age</span>
                  <span className="text-right">Value (Value in Cr.)</span>
                  <span className="text-right">Last updated time</span>
                </div>

                {atRiskOpportunities.length === 0 && (
                  <div className="min-h-[300px] flex items-center justify-center text-sm text-slate-400">
                    No opportunities above {ageCritical} days.
                  </div>
                )}

                <div className="space-y-1.5 mt-1.5">
                  {atRiskOpportunities.map((row, index) => {
                    const age = getAge(row);
                    const value = getOpportunityValueCrores(row);
                    const updatedTime = getUpdatedTime(row) || "—";

                    return (
                      <div
                        key={row["Opportunity ID"] || index}
                        className="grid grid-cols-[minmax(0,1fr)_120px_180px_190px] gap-4 items-center px-5 py-3.5 rounded-xl bg-rose-50 border border-rose-100 min-h-[58px]"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-sm text-slate-800 break-words">
                            {text(row["Opportunity Name"]) || "Unnamed opportunity"}
                          </p>
                          <p className="text-xs text-slate-400 truncate mt-1">
                            {text(row["Customer name"]) || "Unknown customer"}
                          </p>
                        </div>
                        <p className="text-right text-sm font-semibold text-rose-600 whitespace-nowrap">{age} days</p>
                        <p className="text-right text-sm font-semibold text-slate-700 whitespace-nowrap">{formatCrores(value)}</p>
                        <p className="text-right text-[13px] text-slate-500 whitespace-nowrap">{updatedTime}</p>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </ChartCard>
        </div>

      </div>

      {/* ===================================================
          VALUE DISTRIBUTION
      =================================================== */}

      <ChartCard
        title="Opportunity Value Distribution"
        subtitle="Number of opportunities and total value by value band"
      >

        <div className="h-[380px]">

          <ResponsiveContainer
            width="100%"
            height="100%"
          >

            <BarChart
              data={valueBucketData}
              margin={{
                top: 52,
                right: 20,
                left: 10,
                bottom: 20,
              }}
            >

              <CartesianGrid
                strokeDasharray="3 3"
                vertical={false}
                stroke="#e2e8f0"
              />

              <XAxis
                dataKey="name"
                axisLine={false}
                tickLine={false}
              />

              <YAxis
                yAxisId="value"
                axisLine={false}
                tickLine={false}
                tickFormatter={(value) =>
                  formatChartValue(
                    value,
                    currency,
                    valueDisplay
                  )
                }
              />

              <YAxis
                yAxisId="count"
                orientation="right"
                axisLine={false}
                tickLine={false}
              />

              <Tooltip
                content={
                  <ChartTooltip
                    currency={currency}
                    valueDisplay={valueDisplay}
                  />
                }
              />

              <Legend />

              <Bar
                yAxisId="value"
                dataKey="value"
                name="Value"
                fill="#7c3aed"
                radius={[
                  6,
                  6,
                  0,
                  0,
                ]}
              >

                <LabelList
                  content={(props) => (
                    <ValueLabel
                      {...props}
                      currency={currency}
                      display={valueDisplay}
                    />
                  )}
                />

              </Bar>

              <Bar
                yAxisId="count"
                dataKey="opportunities"
                name="Opportunities"
                fill="#a78bfa"
                radius={[
                  6,
                  6,
                  0,
                  0,
                ]}
              >

                <LabelList
                  content={(props) => (
                    <CountLabel
                      {...props}
                    />
                  )}
                />

              </Bar>

            </BarChart>

          </ResponsiveContainer>

        </div>

      </ChartCard>

      {/* ===================================================
          SALES PROCESS DURATION
      =================================================== */}

      <ChartCard
        title="Opportunity Process Duration"
        subtitle="Average versus maximum duration across the sales process"
      >

        <div className="h-[410px]">

          <ResponsiveContainer
            width="100%"
            height="100%"
          >

            <BarChart
              data={processDurationData}
              margin={{
                top: 58,
                right: 20,
                left: 10,
                bottom: 70,
              }}
            >

              <CartesianGrid
                strokeDasharray="3 3"
                vertical={false}
                stroke="#e2e8f0"
              />

              <XAxis
                dataKey="name"
                axisLine={false}
                tickLine={false}
                interval={0}
                angle={-20}
                textAnchor="end"
                height={80}
                tick={{
                  fontSize: 10,
                  fill: "#64748b",
                }}
              />

              <YAxis
                axisLine={false}
                tickLine={false}
                label={{
                  value: "Days",
                  angle: -90,
                  position: "insideLeft",
                }}
              />
              <YAxis
                yAxisId="count"
                orientation="right"
                axisLine={false}
                tickLine={false}
                label={{
                  value: "Count",
                  angle: 90,
                  position: "insideRight",
                }}
              />

              <Tooltip />

              <Legend />

              <Bar
                dataKey="average"
                name="Average Days"
                fill="#3b82f6"
                radius={[
                  6,
                  6,
                  0,
                  0,
                ]}
              >

                <LabelList
                  content={(props) => (
                    <DurationLabel
                      {...props}
                      decimals={1}
                    />
                  )}
                />

              </Bar>

              <Bar
                yAxisId="count"
                dataKey="count"
                name="Count"
                fill="#14b8a6"
                radius={[6, 6, 0, 0]}
              >
                <LabelList content={(props) => <CountLabel {...props} />} />
              </Bar>

              <Bar
                dataKey="maximum"
                name="Maximum Days"
                fill="#f97316"
                radius={[
                  6,
                  6,
                  0,
                  0,
                ]}
              >

                <LabelList
                  content={(props) => (
                    <DurationLabel
                      {...props}
                      decimals={0}
                    />
                  )}
                />

              </Bar>

            </BarChart>

          </ResponsiveContainer>

        </div>

      </ChartCard>

      {/* ===================================================
          TOP OPPORTUNITIES
      =================================================== */}

      <ChartCard
        title="Top Opportunities"
        subtitle="Highest-value opportunities in the current pipeline"
        action={
          <span className="text-xs text-slate-400">
            Top 10
          </span>
        }
      >

        <div className="overflow-x-auto">

          <table className="w-full text-sm">

            <thead>

              <tr className="border-b border-slate-100">

                <th className="text-left py-3 pr-4 font-semibold text-slate-500">
                  Opportunity
                </th>

                <th className="text-left py-3 px-4 font-semibold text-slate-500">
                  Customer
                </th>

                <th className="text-left py-3 px-4 font-semibold text-slate-500">
                  Owner
                </th>

                <th className="text-left py-3 px-4 font-semibold text-slate-500">
                  Stage
                </th>

                <th className="text-left py-3 px-4 font-semibold text-slate-500">
                  Outcome
                </th>

                <th className="text-right py-3 px-4 font-semibold text-slate-500">
                  Age
                </th>

                <th className="text-right py-3 pl-4 font-semibold text-slate-500">
                  Value
                </th>

              </tr>

            </thead>

            <tbody>

              {topOpportunities.map(
                (row, index) => {

                  const age =
                    getAge(row);

                  return (
                    <tr
                      key={
                        row[
                          "Opportunity ID"
                        ] ||
                        index
                      }
                      className="border-b border-slate-50 hover:bg-slate-50"
                    >

                      <td className="py-4 pr-4">

                        <p className="font-semibold text-slate-800">
                          {text(
                            row[
                              "Opportunity Name"
                            ]
                          ) ||
                            "Unnamed"}
                        </p>

                        <p className="text-xs text-slate-400 mt-1">
                          {text(
                            row[
                              "Opportunity ID"
                            ]
                          ) ||
                            "—"}
                        </p>

                      </td>

                      <td className="py-4 px-4 text-slate-600">
                        {text(
                          row[
                            "Customer name"
                          ]
                        ) || "—"}
                      </td>

                      <td className="py-4 px-4 text-slate-600">
                        {getOwner(row)}
                      </td>

                      <td className="py-4 px-4">
                        {getStage(row)}
                      </td>

                      <td className="py-4 px-4">
                        {getOutcome(row)}
                      </td>

                      <td className="py-4 px-4 text-right">
                        <span
                          className={`px-2.5 py-1 rounded-full text-xs font-semibold ${
                            age >
                            ageCritical
                              ? "bg-rose-50 text-rose-700"
                              : age >=
                                ageWarning
                              ? "bg-amber-50 text-amber-700"
                              : "bg-emerald-50 text-emerald-700"
                          }`}
                        >
                          {age}d
                        </span>
                      </td>

                      <td className="py-4 pl-4 text-right font-bold text-slate-900">
                        {formatValue(
                          getOpportunityValue(
                            row
                          ),
                          currency,
                          valueDisplay
                        )}
                      </td>

                    </tr>
                  );
                }
              )}

            </tbody>

          </table>

        </div>

      </ChartCard>

      {/* ===================================================
          FULL REGISTER
      =================================================== */}

      <ChartCard
        title="Opportunity Register"
        subtitle={`Showing ${filteredOpportunities.length} filtered records`}
        action={
          <button
            onClick={() =>
              downloadCSV(
                filteredOpportunities,
                "opportunity-register.csv"
              )
            }
            className="flex items-center gap-2 px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-600"
          >
            <Download size={14} />
            Download Table
          </button>
        }
      >

        <div className="overflow-x-auto">

          <table className="w-full text-sm">

            <thead className="bg-slate-50">

              <tr>

                <th className="text-left px-4 py-3 font-semibold text-slate-500 whitespace-nowrap">
                  Opportunity
                </th>

                <th className="text-left px-4 py-3 font-semibold text-slate-500 whitespace-nowrap">
                  Customer
                </th>

                <th className="text-left px-4 py-3 font-semibold text-slate-500 whitespace-nowrap">
                  Owner
                </th>

                <th className="text-left px-4 py-3 font-semibold text-slate-500 whitespace-nowrap">
                  Stage
                </th>

                <th className="text-left px-4 py-3 font-semibold text-slate-500 whitespace-nowrap">
                  Outcome
                </th>

                <th className="text-left px-4 py-3 font-semibold text-slate-500 whitespace-nowrap">
                  Industry
                </th>

                <th className="text-left px-4 py-3 font-semibold text-slate-500 whitespace-nowrap">
                  Region
                </th>

                <th className="text-right px-4 py-3 font-semibold text-slate-500 whitespace-nowrap">
                  Age
                </th>

                <th className="text-right px-4 py-3 font-semibold text-slate-500 whitespace-nowrap">
                  Value
                </th>

              </tr>

            </thead>

            <tbody>

              {filteredOpportunities.map(
                (row, index) => (
                  <tr
                    key={
                      row[
                        "Opportunity ID"
                      ] ||
                      index
                    }
                    className="border-t border-slate-100 hover:bg-slate-50"
                  >

                    <td className="px-4 py-3 font-medium text-slate-800 whitespace-nowrap">
                      {text(
                        row[
                          "Opportunity Name"
                        ]
                      ) || "—"}
                    </td>

                    <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                      {text(
                        row[
                          "Customer name"
                        ]
                      ) || "—"}
                    </td>

                    <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                      {getOwner(row)}
                    </td>

                    <td className="px-4 py-3 whitespace-nowrap">
                      {getStage(row)}
                    </td>

                    <td className="px-4 py-3 whitespace-nowrap">
                      {getOutcome(row)}
                    </td>

                    <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                      {getIndustry(row)}
                    </td>

                    <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                      {getRegion(row)}
                    </td>

                    <td className="px-4 py-3 text-right font-medium whitespace-nowrap">
                      {getAge(row)} days
                    </td>

                    <td className="px-4 py-3 text-right font-semibold text-slate-900 whitespace-nowrap">
                      {formatValue(
                        getOpportunityValue(
                          row
                        ),
                        currency,
                        valueDisplay
                      )}
                    </td>

                  </tr>
                )
              )}

            </tbody>

          </table>

        </div>

      </ChartCard>

    </div>
  );
}

export default Opportunities;