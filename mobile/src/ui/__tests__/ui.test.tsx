import { fireEvent, render, screen } from '@testing-library/react-native';

import { ThemeProvider } from '@/theme';

import { initials } from '../avatar';
import { Badge } from '../badge';
import { Button } from '../button';
import { Field } from '../field';
import { SectionLabel } from '../page-title';
import { TicketStub } from '../ticket-stub';

describe('Button', () => {
  it('avisa al tocarlo y se anuncia como botón', async () => {
    const onPress = jest.fn();
    await render(<Button label="Enviar ticket" onPress={onPress} />);
    const button = screen.getByRole('button', { name: 'Enviar ticket' });
    fireEvent.press(button);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('ocupado: no acepta toques y lo dice a los lectores de pantalla', async () => {
    const onPress = jest.fn();
    await render(<Button label="Enviando" busy onPress={onPress} />);
    const button = screen.getByRole('button', { name: 'Enviando' });
    fireEvent.press(button);
    expect(onPress).not.toHaveBeenCalled();
    expect(button.props.accessibilityState).toMatchObject({ busy: true, disabled: true });
  });
});

describe('Field', () => {
  it('muestra el error y lo deja como ayuda del campo', async () => {
    await render(<Field label="Correo" value="rosa@" error="Escribe un correo completo." />);
    expect(screen.getByText('Escribe un correo completo.')).toBeTruthy();
    expect(screen.getByLabelText('Correo').props.accessibilityHint).toBe('Escribe un correo completo.');
  });

  it('entrega lo que la persona escribe', async () => {
    const onChangeText = jest.fn();
    await render(<Field label="¿Qué pasa?" value="" onChangeText={onChangeText} />);
    fireEvent.changeText(screen.getByLabelText('¿Qué pasa?'), 'No enciende');
    expect(onChangeText).toHaveBeenCalledWith('No enciende');
  });

  it('deja ver y volver a ocultar una contraseña', async () => {
    await render(<Field label="Contraseña" value="una-clave-larga" secureTextEntry />);
    expect(screen.getByLabelText('Contraseña').props.secureTextEntry).toBe(true);
    await fireEvent.press(screen.getByLabelText('Mostrar contraseña'));
    expect(screen.getByLabelText('Contraseña').props.secureTextEntry).toBe(false);
    await fireEvent.press(screen.getByLabelText('Ocultar contraseña'));
    expect(screen.getByLabelText('Contraseña').props.secureTextEntry).toBe(true);
  });

  it('no ofrece ese botón en un campo corriente', async () => {
    await render(<Field label="Correo" value="" />);
    expect(screen.queryByLabelText('Mostrar correo')).toBeNull();
  });
});

describe('TicketStub', () => {
  it('se lee como una frase completa y abre el ticket', async () => {
    const onPress = jest.fn();
    await render(
      <ThemeProvider scheme="dark">
        <TicketStub
          number="#0042"
          title="El notebook no enciende"
          badge={<Badge label="En revisión" tone="info" />}
          trailing="Hace 20 min"
          accessibilityLabel="Ticket 0042: El notebook no enciende. En revisión."
          onPress={onPress}
        />
      </ThemeProvider>,
    );
    fireEvent.press(screen.getByLabelText('Ticket 0042: El notebook no enciende. En revisión.'));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(screen.getByText('#0042')).toBeTruthy();
    expect(screen.getByText('En revisión')).toBeTruthy();
  });
});

describe('initials', () => {
  it('toma la primera letra del nombre y la del último apellido', () => {
    expect(initials('Rosa Fuentes')).toBe('RF');
    expect(initials('  maría josé  pérez soto ')).toBe('MS');
    expect(initials('Soporte')).toBe('S');
    expect(initials('')).toBe('?');
  });
});

describe('SectionLabel', () => {
  it('se anuncia como encabezado e incluye la cantidad', async () => {
    await render(<SectionLabel label="En curso" count={3} />);
    expect(screen.getByRole('header', { name: 'En curso, 3' })).toBeTruthy();
  });
});
