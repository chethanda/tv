import { Alert, Linking } from 'react-native';
import { dialCustomerPhone, sanitizeDialNumber } from '../src/utils/phoneCall';

describe('Customer phone dialing utility', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('sanitizes valid numbers and rejects missing/short values', () => {
    expect(sanitizeDialNumber('8073781410')).toBe('8073781410');
    expect(sanitizeDialNumber(' +91 90369-78493 ')).toBe('+919036978493');
    expect(sanitizeDialNumber('')).toBeNull();
    expect(sanitizeDialNumber('12345')).toBeNull();
    expect(sanitizeDialNumber(null)).toBeNull();
  });

  it('opens native dialer via tel: URI for valid customer phone numbers', async () => {
    const openSpy = jest.spyOn(Linking, 'openURL').mockResolvedValueOnce(undefined);
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});

    await dialCustomerPhone('8073781410', 'ADITHYA');

    expect(openSpy).toHaveBeenCalledWith('tel:8073781410');
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it('alerts gracefully when phone is missing or dialer cannot open', async () => {
    const openSpy = jest.spyOn(Linking, 'openURL').mockRejectedValueOnce(new Error('No dialer'));
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});

    await dialCustomerPhone('', 'ANANDAPPA');
    expect(alertSpy).toHaveBeenCalledWith(
      'Invalid Phone Number',
      expect.stringContaining('ANANDAPPA'),
    );

    await dialCustomerPhone('9741421223', 'ANANDAPPA');
    expect(openSpy).toHaveBeenCalledWith('tel:9741421223');
    expect(alertSpy).toHaveBeenCalledWith(
      'Dialer Unavailable',
      expect.stringContaining('9741421223'),
    );
  });
});
