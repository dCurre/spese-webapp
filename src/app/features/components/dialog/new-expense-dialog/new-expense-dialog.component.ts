import { Component, Input, OnInit } from '@angular/core';
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap';
import { AngularFireAuth } from '@angular/fire/compat/auth';
import { Expense } from 'src/app/core/services/postgres/expense/expense';
import { ExpenseService } from 'src/app/core/services/postgres/expense/expense.service';
import { ExpenseType, ExpenseTypeService } from 'src/app/core/services/postgres/expense-type/expense-type.service';
import { ExpensesListParticipant } from 'src/app/core/services/postgres/expenses-list/expenses-list-participant';
import { ExpensesListParticipantService } from 'src/app/core/services/postgres/expenses-list/expenses-list-participant.service';
import { UserService } from 'src/app/core/services/postgres/user/user.service';
import Constants from 'src/app/shared/constants/constants';
import DateUtils from 'src/app/shared/utils/date-utils';
import GenericUtils from 'src/app/shared/utils/generic-utils';
import ListUtils from 'src/app/shared/utils/list-utils';
import MathUtils from 'src/app/shared/utils/math-utils';
import StringUtils from 'src/app/shared/utils/string-utils';

@Component({
  selector: 'app-new-expense-dialog',
  templateUrl: './new-expense-dialog.component.html',
  styleUrls: ['./new-expense-dialog.component.css']
})
export class NewExpenseDialogComponent implements OnInit {

  @Input() listID: number;
  @Input() action: string;
  @Input() expense: Expense;

  protected newExpense: Partial<Expense> = {};
  // Passati dalla schermata della lista se gia' caricati; altrimenti li legge il dialogo.
  @Input() participants: ExpensesListParticipant[] = [];
  protected expenseTypes: ExpenseType[] = [];
  protected expenseTooltip: string[] = [];
  protected maxInputText = Constants.maxInputText;
  protected selectedBuyerName: string = '';
  protected touched = { name: false, amount: false, buyer: false, date: false };
  protected selectedDate: string = '';
  protected selectedTypeId: number | null = null;
  // Quote per partecipante (vedi Expense.shares). Modificabili solo con piu' di un partecipante.
  protected shares: { [userId: string]: number } = {};
  protected readonly maxShare = 99;

  constructor(
    public modalService: NgbActiveModal,
    private pgExpenseService: ExpenseService,
    private pgExpenseTypeService: ExpenseTypeService,
    private pgParticipantService: ExpensesListParticipantService,
    private pgUserService: UserService,
    private afAuth: AngularFireAuth,
  ) {}

  ngOnInit(): void {
    this.newExpense = this.expense ? Object.assign({}, this.expense) : {};
    if (!this.participants.length) this.getParticipants(this.listID);
    this.getExpenseTooltip(this.listID);
    this.setDefaultFields();
    this.pgExpenseTypeService.getAll().subscribe({
      next: (res) => this.expenseTypes = res.expense_types,
      error: (e) => console.error('NewExpenseDialogComponent.getExpenseTypes: ', e)
    });
  }

  setDefaultFields() {
    if (GenericUtils.isNullOrUndefined(this.newExpense.name)) this.newExpense.name = '';
    if (GenericUtils.isNullOrUndefined(this.newExpense.amount)) this.newExpense.amount = 0;

    const date = this.newExpense.expense_date && StringUtils.equalsIgnoreCase('Modifica', this.action)
      ? new Date(this.newExpense.expense_date)
      : new Date();

    this.selectedDate = DateUtils.dateToIsoString(date);

    if (this.expense?.owner) {
      this.selectedBuyerName = `${this.expense.owner.name} ${this.expense.owner.surname ?? ''}`;
    }

    this.selectedTypeId = this.expense?.expense_type_id ?? 1;
    this.shares = { ...(this.expense?.shares ?? {}) };
  }

  get showShares(): boolean { return this.participants.length > 1; }

  protected shareActive = (p: ExpensesListParticipant) => this.shareOf(p.user_id) > 0;
  protected expandedId: number | null = null;

  private get totalQuotes(): number {
    return this.participants.reduce((sum, p) => sum + this.shareOf(p.user_id), 0);
  }

  /** Quanto paga una persona (importo * quota / quote totali), null se l'importo non c'è. */
  amountOf(userId: number): number | null {
    const amount = Number(this.newExpense.amount);
    const total = this.totalQuotes;
    if (!(amount > 0) || !total) return null;
    return Math.round(amount * this.shareOf(userId) / total * 100) / 100;
  }

  sharesSummary(): string {
    const included = this.participants.filter(this.shareActive).length;
    const total = this.totalQuotes;
    const multi = total !== included;
    let s = included === 1 ? '1 persona' : `${included} persone`;
    if (multi) s += `, ${total} quote`;
    const amount = Number(this.newExpense.amount);
    if (amount > 0 && total) {
      const each = (Math.round(amount / total * 100) / 100).toLocaleString('it-IT', { style: 'currency', currency: 'EUR' });
      s += multi ? ` · ${each} a quota` : ` · ${each} a testa`;
    }
    return s;
  }

  toggleShare(userId: number) {
    this.shares[userId] = this.shareOf(userId) > 0 ? 0 : 1;
    if (this.expandedId === userId) this.expandedId = null;
  }

  shareOf(userId: number): number { return this.shares[userId] ?? 1; }

  changeShare(userId: number, delta: number) {
    this.shares[userId] = Math.min(this.maxShare, Math.max(0, this.shareOf(userId) + delta));
  }

  private sharesPayload(): { shares?: { [userId: string]: number } } {
    // Partecipanti non caricati: non si inviano, il backend lascia le quote salvate.
    if (!this.showShares) return {};
    const shares: { [userId: string]: number } = {};
    this.participants.forEach(p => {
      const w = this.shareOf(p.user_id);
      if (w !== 1) shares[p.user_id] = w;
    });
    return { shares };
  }

  getParticipants(listId: number) {
    this.pgParticipantService.getByListId(listId).subscribe({
      next: (res) => this.participants = res.participants,
      error: (e) => console.error('NewExpenseDialogComponent.getParticipants: ', e)
    });
  }

  getExpenseTooltip(listId: number) {
    this.pgExpenseService.getByListId(listId).subscribe({
      next: (res) => {
        this.expenseTooltip = [];
        res.expenses.forEach(e => {
          if (!ListUtils.contains(this.expenseTooltip, e.name)) {
            this.expenseTooltip.push(e.name);
          }
        });
      },
      error: (e) => console.error('NewExpenseDialogComponent.getExpenseTooltip: ', e)
    });
  }

  isValid(): boolean {
    return this.isValidExpense(this.newExpense.name!)
      && this.isValidAmount(this.newExpense.amount!)
      && !!this.selectedBuyerName
      && !!this.selectedDate
      && (!this.showShares || this.participants.some(p => this.shareOf(p.user_id) > 0));
  }

  isValidAmount(amount: number) { return MathUtils.isMoreThanZero(amount); }
  isValidExpense(name: string) { return !StringUtils.isNullOrEmpty(name) && name.trim().length <= this.maxInputText; }

  async close() {
    const expenseDate = DateUtils.isoStringToDateString(this.selectedDate);
    const buyer = this.participants.find(p => `${p.name} ${p.surname ?? ''}` === this.selectedBuyerName);
    if (!buyer) return;

    if (!StringUtils.equalsIgnoreCase('Modifica', this.action)) {
      this.pgExpenseService.create({
        name: this.newExpense.name,
        amount: this.newExpense.amount,
        expense_owner_user_id: buyer.user_id,
        expense_list_id: this.listID,
        expense_date: expenseDate,
        expense_type_id: this.selectedTypeId,
        ...this.sharesPayload(),
      }).subscribe({
        next: () => this.modalService.close(),
        error: (e) => console.error('NewExpenseDialogComponent.close insert: ', e)
      });
    } else {
      const firebaseUser = await this.afAuth.currentUser;
      let modifiedById: number | undefined;
      if (firebaseUser?.email) {
        const pgUser = await this.pgUserService.getByEmail(firebaseUser.email).toPromise();
        modifiedById = pgUser?.id;
      }

      this.pgExpenseService.update(this.newExpense.id!, {
        name: this.newExpense.name,
        amount: this.newExpense.amount,
        expense_date: expenseDate,
        expense_owner_user_id: buyer.user_id,
        modified_by: modifiedById,
        expense_type_id: this.selectedTypeId,
        ...this.sharesPayload(),
      }).subscribe({
        next: () => this.modalService.close(),
        error: (e) => console.error('NewExpenseDialogComponent.close update: ', e)
      });
    }
  }
}
