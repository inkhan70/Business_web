import { render, screen } from '@testing-library/react';
import { Footer } from '../Footer';

jest.mock('@/contexts/LanguageContext', () => ({
  useLanguage: () => ({
    t: (key: string) =>
      ({
        'footer.tagline': 'Connect with local businesses',
        'footer.about': 'About Us',
        'footer.contact': 'Contact',
        'footer.privacy': 'Privacy Policy',
        'footer.terms': 'Terms of Service',
      } as Record<string, string>)[key] ?? key,
  }),
}));

describe('Footer', () => {
  it('renders the copyright notice', () => {
    render(<Footer />);
    
    const year = new Date().getFullYear();
    const copyrightText = screen.getByText(`© ${year} business_web. All rights reserved.`);
    
    expect(copyrightText).toBeInTheDocument();
  });

  it('contains links to other pages', () => {
    render(<Footer />);
    
    expect(screen.getByText('About Us')).toBeInTheDocument();
    expect(screen.getByText('Contact')).toBeInTheDocument();
    expect(screen.getByText('Privacy Policy')).toBeInTheDocument();
    expect(screen.getByText('Terms of Service')).toBeInTheDocument();
  });
});
