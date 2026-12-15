import { useState, type FormEvent } from 'react'
import { Button, Card, TextField } from '@nuage/ui'
import { useLogin } from '../hooks/useLogin'
import { formatAppError } from '../i18n/errors'
import { useT } from '../i18n/useT'

export default function LoginPage() {
	const t = useT()
	const { submitting, error, login } = useLogin()
	const [passphrase, setPassphrase] = useState('')

	const handleSubmit = async (e: FormEvent) => {
		e.preventDefault()
		if (await login(passphrase)) {
			setPassphrase('')
		}
	}

	return (
		<div className="login-screen nui-scroll">
			<Card className="login-card">
				<form onSubmit={(e) => void handleSubmit(e)}>
					<div className="login-brand">
						<span className="login-logo" aria-hidden="true" />
						<div>
							<h1 className="login-title app-title-tap">Nuage Notify</h1>
							<p className="login-subtitle">{t('login.subtitle')}</p>
						</div>
					</div>
					<TextField
						id="passphrase-input"
						label={t('login.passphrase.label')}
						type="password"
						placeholder={t('login.passphrase.placeholder')}
						autoComplete="current-password"
						value={passphrase}
						error={formatAppError(t, error)}
						onChange={(e) => setPassphrase(e.target.value)}
					/>
					<Button type="submit" variant="primary" block loading={submitting} disabled={!passphrase.trim()}>
						{t('login.submitLabel')}
					</Button>
				</form>
			</Card>
		</div>
	)
}
