import type { AppConfig } from "../../config.js";
import type { OrderStatus } from "../../constants.js";

export type SimulatorConfig = Pick<
  AppConfig,
  | "SIM_ACCEPTED_MS"
  | "SIM_PREPARING_MS"
  | "SIM_OUT_FOR_DELIVERY_MS"
  | "SIM_DELIVERED_MS"
>;

export interface SimulatedStage {
  status: Exclude<OrderStatus, "CANCELLED">;
  elapsedMs: number;
  note: string;
}

export function getSimulatorStages(config: SimulatorConfig): SimulatedStage[] {
  return [
    { status: "PLACED", elapsedMs: 0, note: "Order placed." },
    {
      status: "ACCEPTED",
      elapsedMs: config.SIM_ACCEPTED_MS,
      note: "Restaurant accepted your order.",
    },
    {
      status: "PREPARING",
      elapsedMs: config.SIM_PREPARING_MS,
      note: "Chef is preparing your meal.",
    },
    {
      status: "OUT_FOR_DELIVERY",
      elapsedMs: config.SIM_OUT_FOR_DELIVERY_MS,
      note: "Delivery partner is on the way.",
    },
    {
      status: "DELIVERED",
      elapsedMs: config.SIM_DELIVERED_MS,
      note: "Order delivered. Enjoy your meal!",
    },
  ];
}

export function computeReachedStages(
  createdAt: Date,
  now: Date,
  config: SimulatorConfig,
): SimulatedStage[] {
  const elapsed = Math.max(0, now.getTime() - createdAt.getTime());
  return getSimulatorStages(config).filter((stage) => elapsed >= stage.elapsedMs);
}
