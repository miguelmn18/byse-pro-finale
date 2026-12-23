// @ts-nocheck

import React, { useEffect, useMemo, useRef, useState } from "react";

import {
  Users,
  Package,
  ShoppingCart,
  BarChart3,
  Store,
  MessageCircle,
  Gift,
  Printer,
  Plus,
  Search,
  Moon,
  Sun,
  Trash2,
  X,
  ChevronRight,
  ChevronLeft,
  Award,
  Percent,
  Eye,
  EyeOff,
  Edit2,
  Check,
  User,
  Lock,
  Menu,
  Bell,
  Clipboard,
  MoreVertical,
  Tag,
  Heart,
  ScanLine,
  List,
  History,
  LayoutGrid,
  TrendingUp,
  Share2,
  Calculator,
  CreditCard,
  Truck,
  Video,
  Music,
  Type,
  Mail,
  Wallet,
  Banknote,
  Save
} from "lucide-react";

import {
  FONT_BODY,
  FONT_DISPLAY,
  SUCCESS,
  DANGER,
  CHANNELS,
  GENDERS,
  FULFILLMENTS,
  MONTH_NAMES,
  MONTH_SHORT,
  WEEKDAY_LABELS,
  WEEKDAY_SHORT,
  seedCustomers,
  seedProducts,
  seedSellers,
  paymentMethods,
  HOUR_WEIGHTS,
  DOW_WEIGHTS,
  HOUR_SLOTS,
  CHANNEL_WEIGHTS,
  GENDER_WEIGHTS,
  FULFILL_WEIGHTS,
  PRESET_COLORS,
  seedSales,
  allSeedSales,
  seedAdEntries,
  seedFiados
} from "../data/constants";

import {
  money,
  formatDateShort,
  formatDateBadge,
  formatDateLong,
  inPeriod,
  sameOrBefore,
  sendWhatsAppMessage,
  sendSMS,
  fiadoDate,
  inputStyle,
  lbl,
  ghostBtn,
  hexAlpha
} from "../utils/helpers";

import {
  SectionTitle,
  StatCard,
  FinanceRow,
  HBar,
  WaveChart,
  Pill,
  SLabel,
  PeriodHeader,
  PeriodModal,
  SingleDatePicker,
  MenuGridScreen,
  LogoMark,
  VipWelcome
} from "../components/common";

import type {
  Product,
  Customer,
  Seller,
  Sale,
  StockLocation,
  AdEntry,
  WaScheduleEntry,
  WelcomeConfig
} from "../types";


function CanaisDeVenda({
  sales,
  card,
  border,
  subtext,
  accent,
  text
}) {
  const totalRevenue = sales.reduce((s, v) => s + Number(v.total || 0), 0);

  const byChannel = CHANNELS.map((ch) => {
    const chSales = sales.filter(
      (s) => (s.sales_channel || s.salesChannel || s.channel || "Loja física") === ch
    );
    const revenue = chSales.reduce((s, v) => s + Number(v.total || 0), 0);
    const uniqueCustomers = new Set(
      chSales.map((s) => s.customer_name || s.customerName || s.customer).filter(Boolean)
    ).size;
    return {
      channel: ch,
      revenue,
      pct: totalRevenue > 0 ? (revenue / totalRevenue) * 100 : 0,
      count: chSales.length,
      uniqueCustomers
    };
  });

  // Mapeamento garantindo que GENDERS ("Masculino", "Feminino", "Prefiro não informar") sempre apareçam
  const genderCounts = {};
  const validGenders = Array.isArray(GENDERS) && GENDERS.length > 0 
    ? GENDERS 
    : ["Masculino", "Feminino", "Prefiro não informar"];

  validGenders.forEach((g) => {
    genderCounts[g] = 0;
  });

  sales.forEach((s) => {
    // Tratamento robusto para extrair o gênero corretamente, cobrindo `gender`, `genders` e valores legados/nulos
    let g = s.gender || s.genders || "Prefiro não informar";
    if (g === "Não informado" || !g) g = "Prefiro não informar";
    
    if (genderCounts[g] !== undefined) {
      genderCounts[g] += 1;
    } else {
      genderCounts["Prefiro não informar"] = (genderCounts["Prefiro não informar"] || 0) + 1;
    }
  });

  const fulfillmentCounts = {};
  sales.forEach((s) => {
    const f = s.delivery_type || s.deliveryType || s.fulfillment || "Retirada";
    fulfillmentCounts[f] = (fulfillmentCounts[f] || 0) + 1;
  });

  const totalSales = sales.length || 1;

  return (
    <div>
      <SectionTitle
        title="Canais de venda"
        sub="Faturamento, clientes e perfil de compra por canal"
        subtext={subtext}
      />

      <div
        style={{
          display: "grid",
          gridTemplateColumns:
            "repeat(auto-fit, minmax(180px,1fr))",
          gap: 12,
          marginBottom: 20
        }}
      >
        {byChannel.map((c) => (
          <div
            key={c.channel}
            style={{
              background: card,
              border: `1px solid ${border}`,
              borderRadius: 12,
              padding: 16
            }}
          >
            <SLabel subtext={subtext}>{c.channel}</SLabel>
            <div
              style={{
                fontFamily: FONT_DISPLAY,
                fontSize: 22
              }}
            >
              {money(c.revenue)}
            </div>
            <div
              style={{
                fontSize: 12,
                color: accent,
                fontWeight: 700,
                marginTop: 2
              }}
            >
              {c.pct.toFixed(1)}% do faturamento
            </div>
            <div
              style={{
                fontSize: 11.5,
                color: subtext,
                marginTop: 6
              }}
            >
              {c.count} venda(s) · {c.uniqueCustomers} cliente(s) único(s)
            </div>
          </div>
        ))}
      </div>

      <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
        <div
          style={{
            background: card,
            border: `1px solid ${border}`,
            borderRadius: 12,
            padding: 18,
            flex: 1,
            minWidth: 220
          }}
        >
          <SLabel subtext={subtext}>Perfil por gênero</SLabel>

          {Object.entries(genderCounts)
            .sort((a, b) => b[1] - a[1])
            .map(([g, c]) => (
              <div key={g} style={{ marginBottom: 8 }}>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    fontSize: 13,
                    marginBottom: 3
                  }}
                >
                  <span>{g}</span>
                  <span style={{ fontWeight: 700 }}>
                    {totalSales > 0 ? ((c / totalSales) * 100).toFixed(0) : 0}%
                  </span>
                </div>
                <HBar
                  pct={totalSales > 0 ? (c / totalSales) * 100 : 0}
                  color={accent}
                  border={border}
                  h={6}
                />
              </div>
            ))}
        </div>

        <div
          style={{
            background: card,
            border: `1px solid ${border}`,
            borderRadius: 12,
            padding: 18,
            flex: 1,
            minWidth: 220
          }}
        >
          <SLabel subtext={subtext}>Delivery x Retirada</SLabel>

          {Object.entries(fulfillmentCounts)
            .sort((a, b) => b[1] - a[1])
            .map(([f, c]) => (
              <div key={f} style={{ marginBottom: 8 }}>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    fontSize: 13,
                    marginBottom: 3
                  }}
                >
                  <span>{f}</span>
                  <span style={{ fontWeight: 700 }}>
                    {((c / totalSales) * 100).toFixed(0)}%
                  </span>
                </div>
                <HBar
                  pct={(c / totalSales) * 100}
                  color={accent}
                  border={border}
                  h={6}
                />
              </div>
            ))}
        </div>
      </div>
    </div>
  );
}

export { CanaisDeVenda };