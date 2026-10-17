import { expect, it } from 'vitest';
import { normalizeSpokenOtp } from './spoken-otp';
it.each(['five four three one','5 4 3 1','5431','OTP is five, four, three, one.','the code is 54 31'])('normalizes a locally transcribed code: %s', text => expect(normalizeSpokenOtp(text)).toBe('5431'));
it.each(['five four three','five four three one two','book five four three one','submit five four three one','five maybe four three one',''])('rejects incomplete or ambiguous speech', text => expect(() => normalizeSpokenOtp(text)).toThrow('four digits'));
