import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { mockRepositories } from '~/services/mockRepositories'
import { apiFetch, getStoredToken, setStoredToken } from '~/services/api'
import type { User } from '~/types/entities'
import { readStoredValue, removeStoredValue, writeStoredValue } from '~/utils/storage'
import {
  isValidEmail,
  normalizeEmail
} from '~/utils/authCredentials'

const AUTH_STORAGE_KEY = 'campuscart.session.v1'
const AUTH_COOKIE_KEY = 'campuscart_session'
const mockUsers = mockRepositories.authentication.users()

type RawBackendUser = Partial<User> & {
  id?: number | string
  role_id?: number | string
  roleName?: string
  role_name?: string
  full_name?: string
  fullName?: string
}

interface BackendAuthResponse {
  token?: string
  accessToken?: string
  access_token?: string
  user?: RawBackendUser
  data?: BackendAuthResponse & RawBackendUser
}

function getErrorStatus(err: unknown): number {
  if (typeof err !== 'object' || err === null) return 0
  if ('statusCode' in err && typeof (err as { statusCode?: unknown }).statusCode === 'number') {
    return (err as { statusCode: number }).statusCode
  }
  if ('status' in err && typeof (err as { status?: unknown }).status === 'number') {
    return (err as { status: number }).status
  }
  return 0
}

function unwrapAuthPayload(raw: BackendAuthResponse | null | undefined): BackendAuthResponse {
  if (!raw || typeof raw !== 'object') return {}
  if (raw.data && typeof raw.data === 'object') {
    const nestedUser = raw.data.user ?? raw.user ?? (
      'email' in raw.data || 'role_id' in raw.data || 'role' in raw.data || 'id' in raw.data || 'user_id' in raw.data
        ? (raw.data as RawBackendUser)
        : undefined
    )
    return {
      ...raw,
      ...raw.data,
      user: nestedUser
    }
  }
  return raw
}

function normalizeBackendUser(
  raw: RawBackendUser | undefined,
  fallbackEmail: string,
  fallbackPayload?: BackendAuthResponse
): User {
  const effectiveEmail = raw?.email || fallbackPayload?.user?.email || fallbackEmail
  const existing = mockUsers.find(
    item => normalizeEmail(item.email) === normalizeEmail(effectiveEmail)
  )

  const rawRoleId = Number(
    raw?.role_id
    ?? (fallbackPayload as { role_id?: number | string } | undefined)?.role_id
    ?? (existing as { role_id?: number } | undefined)?.role_id
  )
  const rawRole = String(
    raw?.role
    || raw?.roleName
    || raw?.role_name
    || (fallbackPayload as { role?: string; roleName?: string } | undefined)?.role
    || (fallbackPayload as { role?: string; roleName?: string } | undefined)?.roleName
    || existing?.role
    || ''
  ).toLowerCase()

  const role: User['role'] =
    rawRoleId === 2 || ['admin', 'administrator', 'superadmin'].includes(rawRole)
      ? 'administrator'
      : 'customer'

  const fullName = String(raw?.full_name || raw?.fullName || '').trim()
  const [firstFromFull = '', ...restName] = fullName.split(/\s+/)
  const now = new Date().toISOString()

  return {
    user_id: Number(raw?.user_id ?? raw?.id ?? existing?.user_id ?? 1),
    first_name: raw?.first_name || firstFromFull || existing?.first_name || 'Campus',
    last_name: raw?.last_name || restName.join(' ') || existing?.last_name || 'Student',
    email: normalizeEmail(effectiveEmail),
    password_hash: existing?.password_hash || '',
    role,
    account_status: (raw?.account_status as User['account_status']) || existing?.account_status || 'active',
    created_at: raw?.created_at || existing?.created_at || now,
    updated_at: raw?.updated_at || existing?.updated_at || now
  }
}

export const useAuthStore = defineStore('auth', () => {
  const user = ref<User | null>(null)
  const token = ref<string>(getStoredToken())
  const loading = ref(false)
  const error = ref('')
  const fieldErrors = ref<{
    firstName?: string
    lastName?: string
    email?: string
    password?: string
    passwordConfirmation?: string
  }>({})
  const sessionCookie = useCookie<number | null>(AUTH_COOKIE_KEY, {
    default: () => null,
    sameSite: 'lax'
  })

  function restore() {
    token.value = getStoredToken()
    const stored = readStoredValue(AUTH_STORAGE_KEY)
    const storedData = stored && typeof stored === 'object'
      ? stored as { userId?: unknown; user?: User; token?: string }
      : null

    if (storedData?.token && !token.value) {
      token.value = storedData.token
      setStoredToken(storedData.token)
    }

    if (storedData?.user) {
      user.value = { ...storedData.user }
      return
    }

    if (sessionCookie.value) {
      const cookieUserId = Number(sessionCookie.value)
      const foundByCookie = Number.isInteger(cookieUserId)
        ? mockUsers.find(item => item.user_id === cookieUserId)
        : null
      if (foundByCookie) {
        user.value = { ...foundByCookie }
      }
    }
  }

  function persist() {
    if (user.value) {
      sessionCookie.value = user.value.user_id
      writeStoredValue(AUTH_STORAGE_KEY, {
        userId: user.value.user_id,
        user: user.value,
        token: token.value
      })
    } else {
      sessionCookie.value = null
      removeStoredValue(AUTH_STORAGE_KEY)
    }
  }

  async function submitBackendLogin(email: string, password: string, expectedAdmin = false) {
    loading.value = true
    error.value = ''
    fieldErrors.value = {}

    const normalizedEmail = normalizeEmail(email)
    if (!normalizedEmail) {
      fieldErrors.value.email = 'Enter your email address.'
    } else if (!isValidEmail(normalizedEmail)) {
      fieldErrors.value.email = 'Enter a valid email address.'
    }
    if (!password) {
      fieldErrors.value.password = 'Enter your password.'
    } else if (password.length < 6) {
      fieldErrors.value.password = 'Password must be at least six characters.'
    }
    if (Object.keys(fieldErrors.value).length) {
      loading.value = false
      return false
    }

    try {
      const rawResponse = await apiFetch<BackendAuthResponse>('/auth/login', {
        method: 'POST',
        body: { email: normalizedEmail, password }
      })
      const data = unwrapAuthPayload(rawResponse)
      const authToken = data.token || data.accessToken || data.access_token || ''
      const normalizedUser = normalizeBackendUser(data.user, normalizedEmail, data)

      if (expectedAdmin && normalizedUser.role !== 'administrator') {
        error.value = 'Use valid administrator credentials to enter the admin area.'
        loading.value = false
        return false
      }
      if (!expectedAdmin && normalizedUser.role === 'administrator') {
        error.value = 'Administrator access is not available in the customer account area.'
        loading.value = false
        return false
      }

      token.value = authToken
      if (authToken) {
        setStoredToken(authToken)
      }
      user.value = normalizedUser
      persist()
      loading.value = false
      return true
    } catch (err: unknown) {
      const status = getErrorStatus(err)
      const rawMessage = err instanceof Error ? err.message : ''

      if (status === 401 || rawMessage.includes('401')) {
        error.value = 'Invalid email or password.'
        fieldErrors.value.password = 'The email or password is incorrect.'
      } else if (status === 429 || rawMessage.includes('429')) {
        error.value = 'Too many sign-in attempts. Please wait a moment and try again.'
      } else {
        error.value = 'Unable to sign in right now. Please try again.'
      }
      loading.value = false
      return false
    }
  }

  async function login(email: string, password: string) {
    return submitBackendLogin(email, password, false)
  }

  async function loginAdmin(email: string, password: string) {
    return submitBackendLogin(email, password, true)
  }

  async function register(input: {
    first_name: string
    last_name: string
    email: string
    password: string
    passwordConfirmation: string
  }) {
    loading.value = true
    error.value = ''
    fieldErrors.value = {}

    const normalizedEmail = normalizeEmail(input.email)
    if (!input.first_name.trim()) {
      fieldErrors.value.firstName = 'Enter your first name.'
    }
    if (!input.last_name.trim()) {
      fieldErrors.value.lastName = 'Enter your last name.'
    }
    if (!normalizedEmail) {
      fieldErrors.value.email = 'Enter your email address.'
    } else if (!isValidEmail(normalizedEmail)) {
      fieldErrors.value.email = 'Enter a valid email address.'
    }
    if (!input.password) {
      fieldErrors.value.password = 'Create a password.'
    } else if (input.password.length < 6) {
      fieldErrors.value.password = 'Password must be at least six characters.'
    }
    if (!input.passwordConfirmation) {
      fieldErrors.value.passwordConfirmation = 'Confirm your password.'
    } else if (input.password !== input.passwordConfirmation) {
      fieldErrors.value.passwordConfirmation = 'Passwords do not match.'
    }
    if (Object.keys(fieldErrors.value).length) {
      loading.value = false
      return false
    }

    try {
      const rawResponse = await apiFetch<BackendAuthResponse>('/auth/register', {
        method: 'POST',
        body: {
          first_name: input.first_name.trim(),
          last_name: input.last_name.trim(),
          email: normalizedEmail,
          password: input.password
        }
      })
      const data = unwrapAuthPayload(rawResponse)
      const authToken = data.token || data.accessToken || data.access_token || ''
      if (authToken) {
        token.value = authToken
        setStoredToken(authToken)
      }
      user.value = normalizeBackendUser(data.user, normalizedEmail, data)
      persist()
      loading.value = false
      return true
    } catch (err: unknown) {
      const status = getErrorStatus(err)
      const rawMessage = err instanceof Error ? err.message : ''

      if (status === 409 || rawMessage.includes('409')) {
        error.value = 'An account with that email address already exists.'
        fieldErrors.value.email = 'This email is already registered.'
      } else if (status === 400 || rawMessage.includes('400')) {
        error.value = 'Please check your registration details and try again.'
      } else {
        error.value = 'Unable to complete registration right now. Please try again.'
      }
      loading.value = false
      return false
    }
  }

  function logout() {
    user.value = null
    token.value = ''
    setStoredToken('')
    persist()
  }

  restore()

  return {
    user,
    token,
    loading,
    error,
    fieldErrors,
    isAuthenticated: computed(() => user.value !== null),
    isAdmin: computed(() => user.value?.role === 'administrator'),
    isCustomer: computed(() => user.value?.role === 'customer'),
    restore,
    login,
    loginAdmin,
    register,
    logout,
    persist
  }
})
