import { fireEvent, render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { createRawSnippet, tick } from 'svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Form from '../Form.svelte';
import { validateBeforeSubmit } from '../form-validation.js';
import PasswordInput from '../PasswordInput.svelte';
import PasswordValidityFixture from './password-validity.fixture.svelte';

function plainForm() {
  document.body.innerHTML = `<form method="POST" action="?/x">
    <label for="e">Email</label><input id="e" name="email" type="email" required />
    <button type="submit">Go</button></form>`;
  const form = document.querySelector('form') as HTMLFormElement;
  const handle = validateBeforeSubmit(form);
  return { form, handle, email: form.querySelector('#e') as HTMLInputElement };
}

describe('validateBeforeSubmit', () => {
  it('shows no reasons on first render but blocks submit via aria-disabled', () => {
    const { form, email } = plainForm();
    expect(form.noValidate).toBe(true);
    expect(email).not.toHaveAttribute('aria-invalid');
    expect(form.querySelector('.smrt-field-error')).toBeNull();
    expect(form.querySelector('button')).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('shows the reason once touched, wired with aria-invalid/describedby', async () => {
    const { form, email } = plainForm();
    await userEvent.click(email);
    await userEvent.tab();
    const msg = form.querySelector('.smrt-field-error') as HTMLElement;
    expect(msg.textContent).toMatch(/\S/);
    expect(email).toHaveAttribute('aria-invalid', 'true');
    expect(email.getAttribute('aria-describedby')).toContain(msg.id);
  });

  it('blocks a submit attempt, reveals reasons and focuses the field', async () => {
    const { form, email } = plainForm();
    const submit = vi.fn();
    form.addEventListener('submit', submit);
    await userEvent.click(screen.getByRole('button', { name: 'Go' }));
    expect(submit).not.toHaveBeenCalled();
    expect(form.querySelector('.smrt-field-error')).not.toBeNull();
    expect(document.activeElement).toBe(email);
  });

  it('lets a valid submit through untouched and clears reasons', async () => {
    const { form, email } = plainForm();
    const submit = vi.fn((e: Event) => e.preventDefault());
    form.addEventListener('submit', submit);
    await userEvent.click(email);
    await userEvent.tab();
    await userEvent.type(email, 'a@b.co');
    expect(form.querySelector('.smrt-field-error')).toBeNull();
    expect(email).not.toHaveAttribute('aria-invalid');
    const go = screen.getByRole('button', { name: 'Go' });
    expect(go).not.toHaveAttribute('aria-disabled');
    await userEvent.click(go);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0][0].defaultPrevented).toBe(true); // only by the test
  });

  it('restores native validation on destroy', () => {
    const { form, handle } = plainForm();
    handle.destroy();
    expect(form.noValidate).toBe(false);
  });
});

describe('PasswordInput', () => {
  it('toggles visibility with an accessible checkbox that is not submitted', async () => {
    render(PasswordInput, { props: { name: 'password' } });
    const field = document.querySelector(
      'input[name="password"]',
    ) as HTMLInputElement;
    expect(field.type).toBe('password');
    const toggle = screen.getByRole('checkbox', { name: 'Show password' });
    expect(toggle).not.toHaveAttribute('name');
    await userEvent.click(toggle);
    expect(field.type).toBe('text');
  });

  it('flags a confirm mismatch with a reason and does not name the confirm field', async () => {
    render(PasswordInput, { props: { name: 'password', confirm: true } });
    const pw = document.querySelector(
      'input[name="password"]',
    ) as HTMLInputElement;
    const confirm = screen.getByLabelText(
      'Confirm password',
    ) as HTMLInputElement;
    expect(confirm.hasAttribute('name')).toBe(false);
    await userEvent.type(pw, 'secret1');
    await userEvent.type(confirm, 'secret2');
    expect(confirm.validationMessage).toBe('Passwords do not match');
    await userEvent.clear(confirm);
    await userEvent.type(confirm, 'secret1');
    expect(confirm.validity.valid).toBe(true);
    await userEvent.type(pw, 'x'); // password changes after confirm
    expect(confirm.validationMessage).toBe('Passwords do not match');
  });
  it('keeps mismatch invalid with blank locale and host captions', async () => {
    const user = userEvent.setup();
    const key = 'ui.password_input.mismatch_message';
    const spanish = { locale: 'es', messages: { [key]: 'No coinciden' } };
    const view = render(PasswordValidityFixture, {
      props: { snapshot: spanish },
    });
    const form = screen.getByRole<HTMLFormElement>('form', {
      name: 'Password validity',
    });
    const password = screen.getByLabelText<HTMLInputElement>('Password');
    const confirm = screen.getByLabelText<HTMLInputElement>('Confirm password');
    expect(confirm.checkValidity()).toBe(true);
    await user.type(password, 'long-example-a');
    await user.type(confirm, 'long-example-b');
    expect(form.checkValidity()).toBe(false);
    expect(confirm.validationMessage).toBe('No coinciden');
    await view.rerender({
      snapshot: { locale: 'es', messages: { [key]: '' } },
    });
    expect(confirm.validity.customError).toBe(true);
    expect(form.checkValidity()).toBe(false);
    expect(confirm.validationMessage).toBe('Passwords do not match');
    await view.rerender({ snapshot: spanish, mismatchMessage: '' });
    expect(form.checkValidity()).toBe(false);
    await view.rerender({ mismatchMessage: 'Literal {SKU}' });
    expect(confirm.validationMessage).toBe('Literal {SKU}');
    await user.clear(confirm);
    expect(form.checkValidity()).toBe(true);
    await view.rerender({ required: true });
    expect(confirm.validity.customError).toBe(false);
    expect(confirm.validity.valueMissing).toBe(true);
    expect(form.checkValidity()).toBe(false);
    await user.type(confirm, 'long-example-a');
    expect(form.checkValidity()).toBe(true);
  });
});

const body = createRawSnippet(() => ({
  render: () =>
    '<div><input name="n" required /><button type="submit">Save</button></div>',
}));

describe('Form validate', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('is opt-in: reasons appear after a blocked submit attempt', async () => {
    render(Form, {
      props: { validate: true, preventDefault: false, children: body },
    });
    await tick();
    const form = document.querySelector('form') as HTMLFormElement;
    expect(form.noValidate).toBe(true);
    expect(form.querySelector('.smrt-field-error')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(form.querySelector('.smrt-field-error')).not.toBeNull();
  });

  it('leaves forms without `validate` alone', () => {
    render(Form, { props: { children: body } });
    const form = document.querySelector('form') as HTMLFormElement;
    expect(form.noValidate).toBe(false);
    expect(form.querySelector('button')).not.toHaveAttribute('aria-disabled');
  });
});

describe('blocked attempt on an aria-disabled submit button', () => {
  it('reveals every invalid field (including untouched) and focuses the first', async () => {
    document.body.innerHTML = '';
    const { container } = render(PasswordInput, {
      props: { name: 'password', confirm: true, required: true },
    });
    const form = document.createElement('form');
    form.method = 'POST';
    form.innerHTML =
      '<input id="dn" name="displayName" required /><button type="submit">Add</button>';
    form.append(container.firstElementChild as Element);
    document.body.append(form);
    const handle = validateBeforeSubmit(form);
    const submit = vi.fn();
    form.addEventListener('submit', submit);
    const pw = form.querySelector('input[name="password"]') as HTMLInputElement;
    const confirm = screen.getByLabelText(
      'Confirm password',
    ) as HTMLInputElement;
    await userEvent.type(pw, 'secret1');
    await userEvent.type(confirm, 'secret2');
    const button = screen.getByRole('button', { name: 'Add' });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    // Reasons must appear on mousedown alone: revealing shifts the layout, so
    // a real button can lose its click (seen in Chrome).
    fireEvent.mouseDown(button);
    expect(form.querySelector('#dn')).toHaveAttribute('aria-invalid', 'true');
    await userEvent.click(button);
    const dn = form.querySelector('#dn') as HTMLInputElement;
    expect(submit).not.toHaveBeenCalled();
    expect(dn).toHaveAttribute('aria-invalid', 'true');
    expect(dn.getAttribute('aria-describedby')).toBeTruthy();
    expect(confirm).toHaveAttribute('aria-invalid', 'true');
    expect(document.activeElement).toBe(dn);
    handle.destroy();
  });
});
