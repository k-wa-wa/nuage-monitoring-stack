import { useState, type FormEvent } from 'react'
import { Button, Card, TextField } from '@nuage/ui'
import { defineMessages, useIntl } from 'react-intl'
import { useLogin } from '../hooks/useLogin'
import { formatAppError } from '../i18n/errors'

const messages = defineMessages({
	subtitle: {
		id: 'login.subtitle',
		defaultMessage: 'クラスタの通知と bot のチャット'
	},
	passphraseLabel: {
		id: 'login.passphraseLabel',
		defaultMessage: '合言葉'
	},
	passphrasePlaceholder: {
		id: 'login.passphrasePlaceholder',
		defaultMessage: '合言葉を入力'
	},
	submit: {
		id: 'login.submit',
		defaultMessage: 'ログイン'
	}
})

export default function LoginPage() {
	const intl = useIntl()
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
							<p className="login-subtitle">{intl.formatMessage(messages.subtitle)}</p>
						</div>
					</div>
					<TextField
						id="passphrase-input"
						label={intl.formatMessage(messages.passphraseLabel)}
						type="password"
						placeholder={intl.formatMessage(messages.passphrasePlaceholder)}
						autoComplete="current-password"
						value={passphrase}
						error={formatAppError(intl, error)}
						onChange={(e) => setPassphrase(e.target.value)}
					/>
					<Button type="submit" variant="primary" block loading={submitting} disabled={!passphrase.trim()}>
						{intl.formatMessage(messages.submit)}
					</Button>
				</form>
			</Card>
		</div>
	)
}
