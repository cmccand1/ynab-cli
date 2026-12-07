import { Command } from 'commander';

export function createMoneyMovementsCommand(): Command {
  return new Command('money-movements').description('Money moved between categories');
}
